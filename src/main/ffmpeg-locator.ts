import { execFile } from 'node:child_process'
import type { EngineCapabilities, VideoEncoderId } from '@shared/types'
import { LGPL_FALLBACK_ORDER, classifyFfmpegBuildConf } from '@shared/ffmpeg-args'
import { findBundledBinary } from './fs-utils'
import { detectWhisperCapabilities } from './whisper-locator'

// First launch after install is the slow case: Windows Defender (and other antivirus tools)
// scan freshly written, unsigned DLLs on first execution, which can take well over 5 seconds.
// Each step gets a normal timeout and one longer retry before we give up.
const INFO_TIMEOUTS_MS = [10_000, 30_000]
const ENCODER_PROBE_TIMEOUTS_MS = [8_000, 20_000]

type ExecResult =
  | { ok: true; stdout: string; stderr: string }
  | { ok: false; timedOut: boolean; stdout: string; stderr: string }

function execOnce(file: string, args: string[], timeoutMs: number): Promise<ExecResult> {
  return new Promise((resolvePromise) => {
    execFile(
      file,
      args,
      { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (!err) {
          resolvePromise({ ok: true, stdout: String(stdout), stderr: String(stderr) })
          return
        }
        const e = err as NodeJS.ErrnoException & { killed?: boolean; signal?: string | null }
        const timedOut = Boolean(e.killed) || e.signal === 'SIGTERM' || e.code === 'ETIMEDOUT'
        resolvePromise({ ok: false, timedOut, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
      }
    )
  })
}

/** Runs a command, retrying with the next (longer) timeout only when the previous attempt timed out. */
async function execWithTimeoutRetry(file: string, args: string[], timeoutsMs: number[]): Promise<ExecResult> {
  let last: ExecResult = { ok: false, timedOut: false, stdout: '', stderr: '' }
  for (const timeoutMs of timeoutsMs) {
    last = await execOnce(file, args, timeoutMs)
    if (last.ok || !last.timedOut) return last
  }
  return last
}

export function resolveBundledFfmpegBinary(name: 'ffmpeg' | 'ffprobe', resourcesPath?: string): string | null {
  return findBundledBinary(['ffmpeg', 'bin'], name, resourcesPath)
}

async function resolveBinary(name: 'ffmpeg' | 'ffprobe', resourcesPath?: string): Promise<string | null> {
  const bundled = resolveBundledFfmpegBinary(name, resourcesPath)
  if (bundled) return bundled
  const res = await execOnce(process.platform === 'win32' ? 'where.exe' : 'which', [name], 4000)
  if (!res.ok) return null
  return res.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? null
}

async function probeEncoder(ffmpegPath: string, encoder: VideoEncoderId): Promise<'ok' | 'failed' | 'timeout'> {
  const res = await execWithTimeoutRetry(
    ffmpegPath,
    [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=black:s=320x240:d=0.1:r=30',
      '-c:v', encoder, '-pix_fmt', 'yuv420p', '-f', 'null', '-'
    ],
    ENCODER_PROBE_TIMEOUTS_MS
  )
  return res.ok ? 'ok' : res.timedOut ? 'timeout' : 'failed'
}

export async function detectEngineCapabilities(
  resourcesPath?: string,
  userDataPath?: string
): Promise<EngineCapabilities> {
  const [ffmpegPath, ffprobePath, whisperCaps] = await Promise.all([
    resolveBinary('ffmpeg', resourcesPath),
    resolveBinary('ffprobe', resourcesPath),
    detectWhisperCapabilities(resourcesPath, userDataPath)
  ])

  if (!ffmpegPath || !ffprobePath) {
    return {
      ffmpegPath,
      ffprobePath,
      ffmpegFound: false,
      selectedEncoder: null,
      availableEncoders: [],
      lgplVerified: false,
      lgplStatus: 'unknown',
      ...whisperCaps
    }
  }

  const [confRes, encRes] = await Promise.all([
    execWithTimeoutRetry(ffmpegPath, ['-hide_banner', '-buildconf'], INFO_TIMEOUTS_MS),
    execWithTimeoutRetry(ffmpegPath, ['-hide_banner', '-encoders'], INFO_TIMEOUTS_MS)
  ])

  // Only claim "GPL" when we actually read the build flags; a failed or timed-out check stays "unknown".
  const lgplStatus: EngineCapabilities['lgplStatus'] = confRes.ok
    ? classifyFfmpegBuildConf(`${confRes.stdout}\n${confRes.stderr}`)
    : 'unknown'
  const listedEncoders = encRes.ok ? `${encRes.stdout}\n${encRes.stderr}` : ''

  const candidates = LGPL_FALLBACK_ORDER.filter((enc) => listedEncoders.includes(enc))
  const probeResults = await Promise.all(
    candidates.map(async (enc) => ({ enc, result: await probeEncoder(ffmpegPath, enc) }))
  )

  const availableEncoders: VideoEncoderId[] = []
  let encoderProbeIncomplete = !encRes.ok
  for (const { enc, result } of probeResults) {
    if (result === 'ok') availableEncoders.push(enc)
    else if (result === 'timeout') encoderProbeIncomplete = true
  }

  return {
    ffmpegPath,
    ffprobePath,
    ffmpegFound: true,
    selectedEncoder: availableEncoders[0] ?? null,
    availableEncoders,
    lgplVerified: lgplStatus === 'verified',
    lgplStatus,
    encoderProbeIncomplete,
    ...whisperCaps
  }
}
