import { sourceTime } from '@shared/pauses'
import '@fontsource/montserrat/800.css'
import '@fontsource/montserrat/900.css'
import '@fontsource/rubik/800.css'
import '@fontsource/bangers/400.css'

import type { CaptionDocument, CaptionStyleConfig, PixelRect, TrimRange } from '@shared/types'
import { OUTPUT_WIDTH } from '@shared/layout'
import { collectTranscriptText, groupWordsIntoCues } from '@shared/captions'
import {
  CAPTION_STYLES,
  getCaptionFrameKey,
  renderCaptions
} from '@shared/caption-renderer'

interface CaptionExportInit {
  doc: CaptionDocument
  style: CaptionStyleConfig
  trim: TrimRange
  fps: number
  totalFrames: number
  bandRect: PixelRect
}

async function ensureFontsLoaded(doc: CaptionDocument, style: CaptionStyleConfig): Promise<void> {
  const meta = CAPTION_STYLES[style.styleId] ?? CAPTION_STYLES.pop
  const transcriptChars = collectTranscriptText(doc)
  const sampleText = `AaBbZz09ÄÖÜäöüéñãłřğ!?.,' ${transcriptChars}`
  const faceSpec = `${meta.fontWeight} ${meta.baseFontSize}px "${meta.fontFamily}"`

  try {
    await document.fonts.load(faceSpec, sampleText)
    await document.fonts.ready
    if (!document.fonts.check(faceSpec, sampleText.slice(0, 64))) {
      await document.fonts.load(`${meta.fontWeight} 72px "${meta.fontFamily}"`)
    }
  } catch {
    // Proceed even if a system fallback glyph is needed
  }
}

async function runExportLoop(port: MessagePort, init: CaptionExportInit): Promise<void> {
  const canvas = document.getElementById('caption-canvas') as HTMLCanvasElement | null
  if (!canvas) {
    port.postMessage({ type: 'error', message: 'Caption export canvas missing' })
    return
  }

  canvas.width = OUTPUT_WIDTH
  canvas.height = init.bandRect.h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    port.postMessage({ type: 'error', message: '2D context unavailable for caption export' })
    return
  }

  await ensureFontsLoaded(init.doc, init.style)

  const cues = groupWordsIntoCues(init.doc.words, init.style.maxWordsPerCue, init.trim)
  let nextFrame = 0
  let credits = 0
  let aborted = false
  let scheduled = false
  let lastNonEmptyKey = ''
  let lastWasNonEmpty = false

  const yieldChannel = new MessageChannel()
  const finish = () => {
    aborted = true
    port.onmessage = null
    yieldChannel.port1.close()
    yieldChannel.port2.close()
    port.close()
    canvas.width = 0
  }

  const pump = () => {
    scheduled = false
    if (aborted) return

    try {
      while (!aborted && credits > 0 && nextFrame < init.totalFrames) {
        const frame = nextFrame++
        credits--

        const timeSec = sourceTime(init.trim, frame / init.fps)
        const key = getCaptionFrameKey(timeSec, init.doc, init.style, init.trim, cues)

        if (!key) {
          lastWasNonEmpty = false
          port.postMessage({ type: 'empty', frame })
          continue
        }

        if (lastWasNonEmpty && key === lastNonEmptyKey) {
          port.postMessage({ type: 'repeat', frame })
          continue
        }

        ctx.clearRect(0, 0, OUTPUT_WIDTH, init.bandRect.h)
        ctx.save()
        ctx.translate(0, -init.bandRect.y)
        const drew = renderCaptions(ctx, timeSec, init.doc, init.style, init.trim, cues)
        ctx.restore()

        if (!drew) {
          lastWasNonEmpty = false
          port.postMessage({ type: 'empty', frame })
          continue
        }

        const imageData = ctx.getImageData(0, 0, OUTPUT_WIDTH, init.bandRect.h)
        const rgbaBytes = new Uint8Array(
          imageData.data.buffer,
          imageData.data.byteOffset,
          imageData.data.byteLength
        )
        lastNonEmptyKey = key
        lastWasNonEmpty = true
        port.postMessage({ type: 'frame', frame, bytes: rgbaBytes })

        if (!aborted && credits > 0 && nextFrame < init.totalFrames) {
          schedulePump()
          return
        }
      }

      if (!aborted && nextFrame >= init.totalFrames) {
        port.postMessage({ type: 'done' })
        finish()
      }
    } catch (err) {
      aborted = true
      port.postMessage({
        type: 'error',
        message: err instanceof Error ? err.message : String(err)
      })
    }
  }

  yieldChannel.port1.onmessage = () => pump()

  const schedulePump = () => {
    if (scheduled || aborted) return
    scheduled = true
    yieldChannel.port2.postMessage(null)
  }

  port.onmessage = (ev) => {
    const msg = ev.data as { type?: string; count?: number }
    if (!msg) return
    if (msg.type === 'abort') {
      finish()
      return
    }
    if (msg.type === 'credit') {
      credits += msg.count ?? 1
      pump()
    }
  }

  port.start()
  port.postMessage({ type: 'ready' })
}

window.addEventListener('message', (ev) => {
  const data = ev.data as { type?: string; initPayload?: CaptionExportInit }
  if (!data || data.type !== 'caption-export-init' || !data.initPayload) return
  const port = ev.ports[0]
  if (!port) return
  runExportLoop(port, data.initPayload).catch((err) => {
    port.postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : String(err)
    })
  })
})
