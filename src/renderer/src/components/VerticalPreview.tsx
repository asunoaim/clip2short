import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Maximize2, Minimize2 } from 'lucide-react'
import type { CaptionDocument, CaptionStyleConfig, LayoutConfig, TrimRange } from '@shared/types'
import {
  OUTPUT_HEIGHT,
  OUTPUT_WIDTH,
  getPipDestRect,
  getPreviewBlurSigma,
  getSplitDimensions,
  getWideBlurLayoutRects,
  rectToEvenPixels
} from '@shared/layout'
import { getHudDestRect, getHudSourceRect } from '@shared/hud'
import { groupWordsIntoCues } from '@shared/captions'
import { getCaptionBandRect, getCaptionFrameKey, renderCaptions } from '@shared/caption-renderer'
import { ensureCaptionFontLoaded, isCaptionFontLoaded } from '@renderer/lib/captionFonts'
import type { PlaybackClock } from '@renderer/lib/playbackClock'

// Approximate percentages of the picture. App controls vary by device and caption length.
const guides = {
  Shorts: { top: 9, bottom: 21, right: 17, actionsTop: 42 },
  TikTok: { top: 11, bottom: 25, right: 18, actionsTop: 34 },
  Reels: { top: 12, bottom: 23, right: 16, actionsTop: 48 }
}
type Guide = 'Off' | keyof typeof guides

function SafeAreas({ platform }: { platform: keyof typeof guides }) {
  const { top, bottom, right, actionsTop } = guides[platform]
  const band = 'absolute bg-black/45 border-dashed border-white/80'
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-30 overflow-hidden rounded-lg">
      <div className={band + ' inset-x-0 top-0 border-b'} style={{ height: `${top}%` }} />
      <div className={band + ' right-0 border-l border-t'}
        style={{ top: `${actionsTop}%`, width: `${right}%`, bottom: `${bottom}%` }} />
      <div className={band + ' inset-x-0 bottom-0 flex items-center justify-center border-t'}
        style={{ height: `${bottom}%` }}>
        <span className="rounded bg-black/70 px-2 py-1 text-[12px] text-white">{platform} controls</span>
      </div>
    </div>
  )
}

interface VerticalPreviewProps {
  expanded: boolean
  onToggleExpanded: () => void
  /** Drag handles drawn over the picture */
  overlay?: React.ReactNode
  /** Pressed anywhere on the preview that isn't a drag handle */
  onBackgroundPointerDown?: () => void
  clipId: string
  poster?: HTMLImageElement | null
  videoEl: HTMLVideoElement | null
  sourceWidth: number
  sourceHeight: number
  layout: LayoutConfig
  trim: TrimRange
  playbackClock: PlaybackClock
  captionDoc: CaptionDocument | null
  captionStyle: CaptionStyleConfig
  onCaptionPositionLive?: (positionY: number) => void
  onCaptionPositionCommit?: (positionY: number) => void
}

const MIN_PREVIEW_W = 360
const MIN_PREVIEW_H = 640

/**
 * Draws the blurred full-bleed background exactly the way the export builds it:
 * For SDR, FFmpeg scales the frame to cover 540×960, crops, then runs `gblur`, which repeats edge pixels
 * past the border. A plain canvas blur would instead fade the edges into transparency (a dark
 * vignette the export doesn't have), so the cropped frame is first padded with its own edge pixels.
 */
function drawBlurredCoverBackground(
  ctx: CanvasRenderingContext2D,
  scratch: HTMLCanvasElement,
  working: HTMLCanvasElement,
  videoEl: HTMLVideoElement | HTMLImageElement,
  vidW: number,
  vidH: number,
  previewW: number,
  previewH: number,
  blurStrength: number
): void {
  const w = OUTPUT_WIDTH / 2
  const h = OUTPUT_HEIGHT / 2
  if (previewW <= w) {
    drawPaddedBlur(ctx, scratch, videoEl, vidW, vidH, previewW, previewH, blurStrength)
    return
  }
  if (working.width !== w || working.height !== h) {
    working.width = w
    working.height = h
  }
  const target = working.getContext('2d')
  if (!target) return
  target.clearRect(0, 0, w, h)
  drawPaddedBlur(target, scratch, videoEl, vidW, vidH, w, h, blurStrength)
  ctx.drawImage(working, 0, 0, previewW, previewH)
}

function drawPaddedBlur(
  ctx: CanvasRenderingContext2D,
  scratch: HTMLCanvasElement,
  videoEl: HTMLVideoElement | HTMLImageElement,
  vidW: number,
  vidH: number,
  previewW: number,
  previewH: number,
  blurStrength: number
): void {
  const sigma = getPreviewBlurSigma(blurStrength, previewW)
  const pad = Math.ceil(sigma * 3)
  const padW = previewW + pad * 2
  const padH = previewH + pad * 2
  if (scratch.width !== padW || scratch.height !== padH) {
    scratch.width = padW
    scratch.height = padH
  }
  const s = scratch.getContext('2d')
  if (!s) return

  // Cover-crop the source into the center (same math as scale=increase + crop)
  const coverScale = Math.max(previewW / vidW, previewH / vidH)
  const cropW = previewW / coverScale
  const cropH = previewH / coverScale
  const sx = (vidW - cropW) / 2
  const sy = (vidH - cropH) / 2
  s.imageSmoothingEnabled = true
  s.clearRect(0, 0, padW, padH)
  s.drawImage(videoEl, sx, sy, cropW, cropH, pad, pad, previewW, previewH)

  if (pad > 0) {
    // Repeat edge rows/columns outward (clamp-to-edge), like FFmpeg's gblur boundary handling
    s.imageSmoothingEnabled = false
    s.drawImage(scratch, pad, pad, previewW, 1, pad, 0, previewW, pad)
    s.drawImage(scratch, pad, pad + previewH - 1, previewW, 1, pad, pad + previewH, previewW, pad)
    s.drawImage(scratch, pad, 0, 1, padH, 0, 0, pad, padH)
    s.drawImage(scratch, pad + previewW - 1, 0, 1, padH, pad + previewW, 0, pad, padH)
  }

  ctx.save()
  ctx.filter = `blur(${sigma}px)`
  ctx.drawImage(scratch, -pad, -pad)
  ctx.restore()
}

export const VerticalPreview = memo(function VerticalPreview({
  expanded,
  onToggleExpanded,
  overlay,
  onBackgroundPointerDown,
  clipId,
  poster,
  videoEl,
  sourceWidth,
  sourceHeight,
  layout,
  trim,
  playbackClock,
  captionDoc,
  captionStyle,
  onCaptionPositionLive,
  onCaptionPositionCommit
}: VerticalPreviewProps) {
  const [guide, setGuide] = useState<Guide>('Off')
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const blurWorkingRef = useRef<HTMLCanvasElement | null>(null)
  const blurScratchRef = useRef<HTMLCanvasElement | null>(null)
  const captionCacheCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const captionCacheKeyRef = useRef<string>('')
  const captionCacheHasPixelsRef = useRef<boolean>(false)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [fontReadyVersion, setFontReadyVersion] = useState(0)
  const [canvasDims, setCanvasDims] = useState<{ w: number; h: number }>({
    w: MIN_PREVIEW_W,
    h: MIN_PREVIEW_H
  })
  const [draggingCaptionY, setDraggingCaptionY] = useState(false)
  const [hoveringCaptionBand, setHoveringCaptionBand] = useState(false)
  const dragStartRef = useRef<{ startClientY: number; startPosY: number; latestPosY: number } | null>(
    null
  )

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const syncBackingSize = () => {
      const rect = container.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
      const nextW = Math.max(MIN_PREVIEW_W, Math.min(OUTPUT_WIDTH, Math.round(rect.width * dpr)))
      const nextH = Math.max(MIN_PREVIEW_H, Math.min(OUTPUT_HEIGHT, Math.round((nextW * 16) / 9)))
      setCanvasDims((prev) => (prev.w === nextW && prev.h === nextH ? prev : { w: nextW, h: nextH }))
    }

    syncBackingSize()
    const observer = new ResizeObserver(syncBackingSize)
    observer.observe(container)
    window.addEventListener('resize', syncBackingSize)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', syncBackingSize)
    }
  }, [])

  const precomputedCues = useMemo(
    () =>
      captionDoc
        ? groupWordsIntoCues(captionDoc.words, captionStyle.maxWordsPerCue, trim)
        : undefined,
    [captionDoc, captionStyle.maxWordsPerCue, trim]
  )

  // Ensure the active bundled caption font is loaded before first caption draw so fallback fonts never flash
  useEffect(() => {
    if (!captionStyle.enabled || !captionDoc || captionDoc.words.length === 0) return
    let cancelled = false
    void ensureCaptionFontLoaded(captionStyle.styleId, captionDoc).then(() => {
      if (cancelled) return
      captionCacheKeyRef.current = ''
      setFontReadyVersion((v) => v + 1)
    })
    return () => {
      cancelled = true
    }
  }, [captionStyle.enabled, captionStyle.styleId, captionDoc])

  const stateRef = useRef({
    layout,
    trim,
    captionDoc,
    captionStyle,
    precomputedCues,
    canvasDims,
    fontReadyVersion
  })
  stateRef.current = {
    layout,
    trim,
    captionDoc,
    captionStyle,
    precomputedCues,
    canvasDims,
    fontReadyVersion
  }

  const drawFrame = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas || !videoEl) return
    const frame = videoEl.readyState >= 2 ? videoEl : poster
    if (!frame) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const getBlurScratch = (): HTMLCanvasElement => {
      if (!blurScratchRef.current) blurScratchRef.current = document.createElement('canvas')
      return blurScratchRef.current
    }

    const {
      layout: cur,
      trim: curTrim,
      captionDoc: curDoc,
      captionStyle: curStyle,
      precomputedCues: curCues,
      canvasDims: dims,
      fontReadyVersion: curFontVersion
    } = stateRef.current

    const previewW = dims.w
    const previewH = dims.h
    if (canvas.width !== previewW || canvas.height !== previewH) {
      canvas.width = previewW
      canvas.height = previewH
    }
    const scaleX = previewW / OUTPUT_WIDTH
    const scaleY = previewH / OUTPUT_HEIGHT

    const vidW = 'videoWidth' in frame ? frame.videoWidth : frame.naturalWidth
    const vidH = 'videoHeight' in frame ? frame.videoHeight : frame.naturalHeight
    const ratioX = vidW / Math.max(1, sourceWidth)
    const ratioY = vidH / Math.max(1, sourceHeight)

    ctx.save()
    ctx.clearRect(0, 0, previewW, previewH)
    ctx.fillStyle = '#141518'
    ctx.fillRect(0, 0, previewW, previewH)

    if (cur.mode === 'split') {
      const { topHeight } = getSplitDimensions(cur.splitRatio)
      const cam = rectToEvenPixels(cur.facecamRect, sourceWidth, sourceHeight)
      const game = rectToEvenPixels(cur.gameplayRect, sourceWidth, sourceHeight)

      const topH = Math.round(topHeight * scaleY)
      const botH = previewH - topH

      ctx.drawImage(
        frame,
        cam.x * ratioX,
        cam.y * ratioY,
        cam.w * ratioX,
        cam.h * ratioY,
        0,
        0,
        previewW,
        topH
      )
      ctx.drawImage(
        frame,
        game.x * ratioX,
        game.y * ratioY,
        game.w * ratioX,
        game.h * ratioY,
        0,
        topH,
        previewW,
        botH
      )
    } else if (cur.mode === 'pip') {
      const game = rectToEvenPixels(cur.gameplayRect, sourceWidth, sourceHeight)
      const cam = rectToEvenPixels(cur.facecamRect, sourceWidth, sourceHeight)
      const pip = getPipDestRect(cur)

      ctx.drawImage(
        frame,
        game.x * ratioX,
        game.y * ratioY,
        game.w * ratioX,
        game.h * ratioY,
        0,
        0,
        previewW,
        previewH
      )

      ctx.drawImage(
        frame,
        cam.x * ratioX,
        cam.y * ratioY,
        cam.w * ratioX,
        cam.h * ratioY,
        pip.x * scaleX,
        pip.y * scaleY,
        pip.w * scaleX,
        pip.h * scaleY
      )
    } else if (cur.mode === 'wide-blur') {
      drawBlurredCoverBackground(
        ctx,
        getBlurScratch(),
        (blurWorkingRef.current ??= document.createElement('canvas')),
        frame,
        vidW,
        vidH,
        previewW,
        previewH,
        cur.blurStrength
      )

      const game = rectToEvenPixels(cur.gameplayRect, sourceWidth, sourceHeight)
      const { gameplay: fgRect, cam: camDest } = getWideBlurLayoutRects(cur)
      ctx.drawImage(
        frame,
        game.x * ratioX,
        game.y * ratioY,
        game.w * ratioX,
        game.h * ratioY,
        fgRect.x * scaleX,
        fgRect.y * scaleY,
        fgRect.w * scaleX,
        fgRect.h * scaleY
      )

      if (camDest) {
        const cam = rectToEvenPixels(cur.facecamRect, sourceWidth, sourceHeight)
        ctx.drawImage(
          frame,
          cam.x * ratioX,
          cam.y * ratioY,
          cam.w * ratioX,
          cam.h * ratioY,
          camDest.x * scaleX,
          camDest.y * scaleY,
          camDest.w * scaleX,
          camDest.h * scaleY
        )
      }
    } else if (cur.mode === 'blur') {
      drawBlurredCoverBackground(
        ctx,
        getBlurScratch(),
        (blurWorkingRef.current ??= document.createElement('canvas')),
        frame,
        vidW,
        vidH,
        previewW,
        previewH,
        cur.blurStrength
      )

      const fgW = previewW
      const fgH = (previewW * vidH) / Math.max(1, vidW)
      const fgY = (previewH - fgH) / 2
      ctx.drawImage(frame, 0, fgY, fgW, fgH)
    } else {
      const game = rectToEvenPixels(cur.gameplayRect, sourceWidth, sourceHeight)
      ctx.drawImage(
        frame,
        game.x * ratioX,
        game.y * ratioY,
        game.w * ratioX,
        game.h * ratioY,
        0,
        0,
        previewW,
        previewH
      )
    }

    for (const cutout of cur.hudCutouts ?? []) {
      const src = getHudSourceRect(cutout, sourceWidth, sourceHeight)
      const dest = getHudDestRect(cutout, sourceWidth, sourceHeight)
      ctx.drawImage(
        frame,
        src.x * ratioX,
        src.y * ratioY,
        src.w * ratioX,
        src.h * ratioY,
        dest.x * scaleX,
        dest.y * scaleY,
        dest.w * scaleX,
        dest.h * scaleY
      )
    }

    // 1:1 shared pure-TS caption renderer cached per quantized frame key so ~90% of frames blit in one drawImage
    if (curStyle.enabled && curDoc && curDoc.words.length > 0 && isCaptionFontLoaded(curStyle.styleId)) {
      const mediaTime = Number.isFinite(videoEl.currentTime)
        ? videoEl.currentTime
        : playbackClock.get()
      const frameKey = getCaptionFrameKey(mediaTime, curDoc, curStyle, curTrim, curCues)
      if (frameKey) {
        const bandRect = getCaptionBandRect(curStyle)
        const cacheW = previewW
        const cacheH = Math.max(1, Math.ceil(bandRect.h * scaleY))
        const cacheKey = `${frameKey}@${cacheW}x${cacheH}@${curDoc.language ?? ''}@f${curFontVersion}`
        if (!captionCacheCanvasRef.current) {
          captionCacheCanvasRef.current = document.createElement('canvas')
        }
        const cacheCanvas = captionCacheCanvasRef.current
        if (captionCacheKeyRef.current !== cacheKey) {
          if (cacheCanvas.width !== cacheW || cacheCanvas.height !== cacheH) {
            cacheCanvas.width = cacheW
            cacheCanvas.height = cacheH
          }
          const cctx = cacheCanvas.getContext('2d')
          if (cctx) {
            cctx.clearRect(0, 0, cacheW, cacheH)
            cctx.save()
            cctx.scale(scaleX, scaleY)
            cctx.translate(0, -bandRect.y)
            captionCacheHasPixelsRef.current = renderCaptions(
              cctx,
              mediaTime,
              curDoc,
              curStyle,
              curTrim,
              curCues
            )
            cctx.restore()
            captionCacheKeyRef.current = cacheKey
          }
        }
        if (captionCacheHasPixelsRef.current) {
          ctx.drawImage(cacheCanvas, 0, bandRect.y * scaleY)
        }
      }
    }

    ctx.restore()
  }, [videoEl, poster, sourceWidth, sourceHeight, playbackClock])

  useEffect(() => {
    drawFrame()
  }, [layout, trim, captionDoc, captionStyle, precomputedCues, canvasDims, fontReadyVersion, drawFrame])

  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas) {
      canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
    }
    captionCacheKeyRef.current = ''
    if (!videoEl) return

    let active = true
    let vfcHandle: number | null = null
    const hasRvfc = typeof videoEl.requestVideoFrameCallback === 'function'

    const ensureRvfc = () => {
      if (!active || !hasRvfc || vfcHandle !== null) return
      vfcHandle = videoEl.requestVideoFrameCallback(() => {
        vfcHandle = null
        drawFrame()
        ensureRvfc()
      })
    }

    const onEvent = () => drawFrame()
    const onPlayEvent = () => ensureRvfc()
    videoEl.addEventListener('loadeddata', onEvent)
    videoEl.addEventListener('canplay', onEvent)
    videoEl.addEventListener('seeked', onEvent)
    if (!hasRvfc) {
      videoEl.addEventListener('timeupdate', onEvent)
    }
    videoEl.addEventListener('play', onPlayEvent)
    videoEl.addEventListener('playing', onPlayEvent)
    drawFrame()
    ensureRvfc()

    return () => {
      active = false
      videoEl.removeEventListener('loadeddata', onEvent)
      videoEl.removeEventListener('canplay', onEvent)
      videoEl.removeEventListener('seeked', onEvent)
      if (!hasRvfc) {
        videoEl.removeEventListener('timeupdate', onEvent)
      }
      videoEl.removeEventListener('play', onPlayEvent)
      videoEl.removeEventListener('playing', onPlayEvent)
      if (vfcHandle !== null && 'cancelVideoFrameCallback' in videoEl) {
        videoEl.cancelVideoFrameCallback(vfcHandle)
      }
    }
  }, [clipId, videoEl, drawFrame])

  const canDragCaptions =
    captionStyle.enabled &&
    Boolean(captionDoc && captionDoc.words.some((w) => !w.deleted)) &&
    Boolean(onCaptionPositionLive && onCaptionPositionCommit)

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    onBackgroundPointerDown?.()
    if (document.activeElement instanceof HTMLElement && document.activeElement !== e.currentTarget) {
      document.activeElement.blur()
    }
    if (!canDragCaptions || !containerRef.current) return
    const rect = containerRef.current.getBoundingClientRect()
    const clickFracY = (e.clientY - rect.top) / Math.max(1, rect.height)
    // Only capture pointer if grabbing near the caption band (+/- 16% of frame height)
    if (Math.abs(clickFracY - captionStyle.positionY) > 0.16) return

    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    dragStartRef.current = {
      startClientY: e.clientY,
      startPosY: captionStyle.positionY,
      latestPosY: captionStyle.positionY
    }
    setDraggingCaptionY(true)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const container = containerRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    const drag = dragStartRef.current
    if (!drag) {
      if (!canDragCaptions) {
        if (hoveringCaptionBand) setHoveringCaptionBand(false)
        return
      }
      const hoverFracY = (e.clientY - rect.top) / Math.max(1, rect.height)
      const nearBand = Math.abs(hoverFracY - captionStyle.positionY) <= 0.16
      if (nearBand !== hoveringCaptionBand) setHoveringCaptionBand(nearBand)
      return
    }
    const deltaFrac = (e.clientY - drag.startClientY) / Math.max(1, rect.height)
    let nextY = Math.max(0.18, Math.min(0.84, drag.startPosY + deltaFrac))
    // Gentle snap to 50% center or 62% split-seam comfort line
    if (Math.abs(nextY - 0.5) < 0.012) nextY = 0.5
    else if (Math.abs(nextY - 0.62) < 0.012) nextY = 0.62
    drag.latestPosY = Number(nextY.toFixed(3))
    onCaptionPositionLive?.(drag.latestPosY)
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStartRef.current
    if (!drag) return
    dragStartRef.current = null
    setDraggingCaptionY(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (Math.abs(drag.latestPosY - drag.startPosY) > 0.001) {
      onCaptionPositionCommit?.(drag.latestPosY)
    }
  }

  return (
    <div className={expanded
      ? 'relative flex min-w-0 flex-1 items-center justify-center p-2'
      : 'flex w-[clamp(200px,24vw,304px)] shrink-0 flex-col items-center justify-center border-l border-[var(--border-hairline)] bg-[var(--surface-backdrop)] px-4 py-3'}>
      <div className={`flex items-center justify-between text-[12px] text-[var(--text-secondary)] ${expanded ? 'absolute right-4 top-3 gap-2' : 'mb-2 w-full gap-1'}`}>
        <span title="1080×1920" className={expanded ? 'tabular-nums text-[var(--text-muted)]' : undefined}>
          {expanded ? '1080×1920' : '9:16 Preview'}
        </span>
        <div className="flex items-center gap-1">
          <select
            aria-label="Platform safe areas"
            title="Shaded areas show where app controls may cover the video. Guides never export."
            value={guide}
            onChange={(event) => {
              setGuide(event.currentTarget.value as Guide)
              event.currentTarget.blur()
            }}
            onKeyDown={(event) => {
              if (expanded && event.key === 'Escape') onToggleExpanded()
            }}
            className="h-7 cursor-pointer rounded border border-[var(--border-strong)] bg-[var(--surface-base)] px-1.5 text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            <option value="Off">Guides off</option>
            <option value="Shorts">Shorts</option>
            <option value="TikTok">TikTok</option>
            <option value="Reels">Reels</option>
          </select>
          <button type="button" onClick={onToggleExpanded}
            aria-label={expanded ? 'Restore editor' : 'Expand preview'}
            title={expanded ? 'Restore editor (Esc)' : 'Expand preview'}
            className="pressable grid size-7 place-items-center rounded hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]">
            {expanded ? <Minimize2 size={16} strokeWidth={1.5} /> : <Maximize2 size={16} strokeWidth={1.5} />}
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          if (!dragStartRef.current) setHoveringCaptionBand(false)
        }}
        title={canDragCaptions ? 'Drag captions vertically to reposition' : undefined}
        // Width is capped by the available height so the box always stays exactly 9:16
        // (a max-height alone would squash the preview in wide but short windows).
        style={{ maxWidth: expanded ? 'min(calc(100% - 460px), calc((100dvh - 168px) * 9 / 16))' : 'calc((100dvh - 216px) * 9 / 16)' }}
        className={`group/preview relative aspect-[9/16] w-full ${
          draggingCaptionY
            ? 'cursor-ns-resize'
            : hoveringCaptionBand
              ? 'cursor-ns-resize'
              : ''
        }`}
      >
        {/* Only the picture is clipped, so handles at its edge stay grabbable */}
        <div className="h-full w-full overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--surface-base)]">
          <canvas
            ref={canvasRef}
            width={canvasDims.w}
            height={canvasDims.h}
            className="block h-full w-full"
          />
        </div>
        {overlay}
        {guide !== 'Off' && <SafeAreas platform={guide} />}
        {(draggingCaptionY || hoveringCaptionBand) && (
          <div
            className={`pointer-events-none absolute inset-x-0 border-t border-dashed ${
              draggingCaptionY ? 'border-[var(--accent)]' : 'border-[var(--accent)]/45'
            }`}
            style={{ top: `${captionStyle.positionY * 100}%` }}
          />
        )}
      </div>
    </div>
  )
})
