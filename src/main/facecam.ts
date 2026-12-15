/**
 * Facecam detection process. Runs apart from the media engine so a slow or crashing detection can
 * be killed without touching imports, captions, or exports. One request per process, then exit.
 */
import { execFile, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as ort from 'onnxruntime-web/wasm'
import type { FacecamDetection } from '@shared/types'
import { errorMessage } from './fs-utils'
import {
  FACE_INPUT_SIZE,
  decodeFaces,
  detectFacecam,
  fillModelInput,
  getSampleTimes,
  remainingScanRegions,
  type FaceHit,
  type GrayFrame,
  type YunetOutputs
} from '@shared/facecam-detect'

interface FacecamRequest {
  type: 'detect'
  ffmpegPath: string
  proxyPath: string
  durationSec: number
  sourceWidth: number
  sourceHeight: number
  resourceDirs: string[]
}

const FRAME_HEIGHT = 720
const DETECT_BUDGET_MS = 6000
const children = new Set<ChildProcess>()

function killChildren(): void {
  for (const child of children) child.kill()
  children.clear()
}

function findResource(dirs: string[], name: string): string {
  const found = dirs.map((dir) => join(dir, name)).find((p) => existsSync(p))
  if (!found) throw new Error(`Missing ${name}`)
  return found
}

function extractFrames(req: FacecamRequest, width: number): Promise<Uint8Array[]> {
  const times = getSampleTimes(req.durationSec)
  const frameBytes = width * FRAME_HEIGHT * 3
  const scale = `scale=${width}:${FRAME_HEIGHT}`
  const args = ['-v', 'error', '-nostdin']
  if (req.durationSec <= 20) {
    // Decode dense samples sequentially. Use the same millisecond targets as indexed seeks.
    const select = times.map((t, i) => `eq(selected_n,${i})*gte(t,${t.toFixed(3)})`).join('+')
    args.push('-i', req.proxyPath, '-vf', `select='${select}',${scale}`)
  } else {
    // One batch of indexed reads avoids decoding minutes of intervening frames.
    const filters = times.map((t, i) => {
      args.push('-threads', '1', '-ss', t.toFixed(3), '-i', req.proxyPath)
      return `[${i}:v]trim=end_frame=1,setpts=PTS-STARTPTS[v${i}]`
    })
    const inputs = times.map((_, i) => `[v${i}]`).join('')
    filters.push(`${inputs}concat=n=${times.length}:v=1:a=0,${scale}`)
    args.push('-filter_complex', filters.join(';'))
  }
  args.push('-frames:v', String(times.length), '-fps_mode', 'passthrough',
    '-f', 'rawvideo', '-pix_fmt', 'bgr24', 'pipe:1')
  return new Promise((resolve) => {
    const child = execFile(
      req.ffmpegPath, args,
      {
        encoding: 'buffer',
        maxBuffer: frameBytes * times.length + 1024,
        timeout: DETECT_BUDGET_MS,
        windowsHide: true
      },
      (err, stdout) => {
        children.delete(child)
        if (err || stdout.length !== frameBytes * times.length) return resolve([])
        resolve(times.map((_, i) => stdout.subarray(i * frameBytes, (i + 1) * frameBytes)))
      }
    )
    children.add(child)
  })
}

/** Half-size grayscale, enough for motion and border checks. */
function toHalfGray(bgr: Uint8Array, width: number, height: number): GrayFrame {
  const w = width >> 1
  const h = height >> 1
  const data = new Uint8Array(w * h)
  const luma = (i: number): number => bgr[i] * 0.114 + bgr[i + 1] * 0.587 + bgr[i + 2] * 0.299
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * 2 * width + x * 2) * 3
      data[y * w + x] = (luma(i) + luma(i + 3) + luma(i + width * 3) + luma(i + width * 3 + 3)) / 4
    }
  }
  return { width: w, height: h, data }
}

async function detect(req: FacecamRequest): Promise<FacecamDetection | null> {
  const startedAt = Date.now()
  const width = Math.round((FRAME_HEIGHT * req.sourceWidth) / Math.max(1, req.sourceHeight) / 2) * 2
  const framesPromise = extractFrames(req, width)

  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmBinary = new Uint8Array(
    readFileSync(findResource(req.resourceDirs, 'ort-wasm-simd-threaded.wasm'))
  ).buffer
  const session = await ort.InferenceSession.create(
    new Uint8Array(readFileSync(findResource(req.resourceDirs, 'face_detection_yunet_2023mar.onnx'))),
    { executionProviders: ['wasm'] }
  )

  const frames = await framesPromise
  if (!frames.length) return null
  const input = new Float32Array(3 * FACE_INPUT_SIZE * FACE_INPUT_SIZE)
  const hitsByFrame: FaceHit[][] = []
  const grays: GrayFrame[] = []
  for (const bgr of frames) {
    // Samples run in clip order, so a partial set would only cover the start: give up instead
    if (Date.now() - startedAt > DETECT_BUDGET_MS) return null
    const hits: FaceHit[] = []
    for (const region of remainingScanRegions(hitsByFrame, frames.length)) {
      const scale = fillModelInput(input, bgr, width, FRAME_HEIGHT, region)
      const out = await session.run({
        input: new ort.Tensor('float32', input, [1, 3, FACE_INPUT_SIZE, FACE_INPUT_SIZE])
      })
      hits.push(...decodeFaces(out as unknown as YunetOutputs, width, FRAME_HEIGHT, region, scale))
    }
    hitsByFrame.push(hits)
    grays.push(toHalfGray(bgr, width, FRAME_HEIGHT))
  }
  return detectFacecam(hitsByFrame, grays, width, FRAME_HEIGHT)
}

process.on('exit', killChildren)
process.on('disconnect', () => process.exit(0))

process.parentPort?.on('message', async (event) => {
  const msg = event.data as FacecamRequest | { type: 'cancel' }
  if (msg.type === 'cancel') {
    killChildren()
    process.exit(0)
  }
  try {
    process.parentPort.postMessage({ ok: true, result: await detect(msg) })
  } catch (err) {
    process.parentPort.postMessage({ ok: false, error: errorMessage(err) })
  }
})
