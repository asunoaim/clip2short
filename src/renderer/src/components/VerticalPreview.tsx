import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Maximize2, Minimize2 } from 'lucide-react'
import type { CaptionDocument, CaptionStyleConfig, LayoutConfig, PixelRect, TrimRange } from '@shared/types'
import {
  OUTPUT_HEIGHT,
  OUTPUT_WIDTH,
  clamp,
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
import { cn } from '@renderer/lib/cn'
import { blurActive } from '@renderer/lib/editorKeys'
import { observePreviewWidth } from '@renderer/lib/previewSize'
import { subscribeVideoFrames } from '@renderer/lib/videoFrames'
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
  soloName?: string
  onHearMix: () => void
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
  onCaptionPositionLive?: (positionY: number, manual: boolean) => void
  onCaptionPositionCommit?: (positionY: number) => void
}

const MIN_PREVIEW_W = 360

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
  s.imageSmoothingEnabled = true
  s.clearRect(0, 0, padW, padH)
  s.drawImage(videoEl, (vidW - cropW) / 2, (vidH - cropH) / 2, cropW, cropH, pad, pad, previewW, previewH)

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

/**
 * Draws the blurred full-bleed background matching export: scales to 540×960, crops, pads edges, then blurs.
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

export const VerticalPreview = memo(function VerticalPreview({
  expanded, soloName, onHearMix, onToggleExpanded, overlay, onBackgroundPointerDown,
  clipId, poster, videoEl, sourceWidth, sourceHeight, layout, trim, playbackClock,
  captionDoc, captionStyle, onCaptionPositionLive, onCaptionPositionCommit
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
  const previewWidthRef = useRef(MIN_PREVIEW_W)
  const [draggingCaptionY, setDraggingCaptionY] = useState(false)
  const [hoveringCaptionBand, setHoveringCaptionBand] = useState(false)
  const dragStartRef = useRef<{ startClientY: number; startPosY: number; latestPosY: number; wasManual: boolean } | null>(null)

  const precomputedCues = useMemo(
    () => (captionDoc ? groupWordsIntoCues(captionDoc.words, captionStyle.maxWordsPerCue, trim) : undefined),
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
    return () => { cancelled = true }
  }, [captionStyle.enabled, captionStyle.styleId, captionDoc])

  const stateRef = useRef({ layout, trim, captionDoc, captionStyle, precomputedCues, fontReadyVersion })
  stateRef.current = { layout, trim, captionDoc, captionStyle, precomputedCues, fontReadyVersion }

  const drawFrame = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas || !videoEl) return
    const frame = videoEl.readyState >= 2 ? videoEl : poster
    if (!frame) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const { layout: cur, trim: curTrim, captionDoc: curDoc, captionStyle: curStyle, precomputedCues: curCues, fontReadyVersion: curFontVersion } = stateRef.current
    const previewW = previewWidthRef.current
    const previewH = Math.round((previewW * OUTPUT_HEIGHT) / OUTPUT_WIDTH)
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

    const drawCrop = (src: PixelRect, dx: number, dy: number, dw: number, dh: number) =>
      ctx.drawImage(frame, src.x * ratioX, src.y * ratioY, src.w * ratioX, src.h * ratioY, dx, dy, dw, dh)
    const drawDest = (src: PixelRect, dst: PixelRect) =>
      drawCrop(src, dst.x * scaleX, dst.y * scaleY, dst.w * scaleX, dst.h * scaleY)
    const drawBlurBg = () =>
      drawBlurredCoverBackground(
        ctx,
        (blurScratchRef.current ??= document.createElement('canvas')),
        (blurWorkingRef.current ??= document.createElement('canvas')),
        frame, vidW, vidH, previewW, previewH, cur.blurStrength
      )

    ctx.save()
    ctx.clearRect(0, 0, previewW, previewH)
    ctx.fillStyle = '#141518'
    ctx.fillRect(0, 0, previewW, previewH)

    if (cur.mode === 'split') {
      const topH = Math.round(getSplitDimensions(cur.splitRatio).topHeight * scaleY)
      drawCrop(rectToEvenPixels(cur.facecamRect, sourceWidth, sourceHeight), 0, 0, previewW, topH)
      drawCrop(rectToEvenPixels(cur.gameplayRect, sourceWidth, sourceHeight), 0, topH, previewW, previewH - topH)
    } else if (cur.mode === 'pip') {
      drawCrop(rectToEvenPixels(cur.gameplayRect, sourceWidth, sourceHeight), 0, 0, previewW, previewH)
      drawDest(rectToEvenPixels(cur.facecamRect, sourceWidth, sourceHeight), getPipDestRect(cur))
    } else if (cur.mode === 'wide-blur') {
      drawBlurBg()
      const { gameplay: fgRect, cam: camDest } = getWideBlurLayoutRects(cur)
      drawDest(rectToEvenPixels(cur.gameplayRect, sourceWidth, sourceHeight), fgRect)
      if (camDest) drawDest(rectToEvenPixels(cur.facecamRect, sourceWidth, sourceHeight), camDest)
    } else if (cur.mode === 'blur') {
      drawBlurBg()
      const fit = Math.min(previewW / vidW, previewH / vidH)
      const fgW = vidW * fit
      const fgH = vidH * fit
      ctx.drawImage(frame, (previewW - fgW) / 2, (previewH - fgH) / 2, fgW, fgH)
    } else {
      drawCrop(rectToEvenPixels(cur.gameplayRect, sourceWidth, sourceHeight), 0, 0, previewW, previewH)
    }

    for (const cutout of cur.hudCutouts ?? []) {
      drawDest(getHudSourceRect(cutout, sourceWidth, sourceHeight), getHudDestRect(cutout, sourceWidth, sourceHeight))
    }

    // 1:1 shared pure-TS caption renderer cached per quantized frame key so ~90% of frames blit in one drawImage
    if (curStyle.enabled && curDoc && curDoc.words.length > 0 && isCaptionFontLoaded(curStyle.styleId)) {
      const mediaTime = Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : playbackClock.get()
      const frameKey = getCaptionFrameKey(mediaTime, curDoc, curStyle, curTrim, curCues)
      if (frameKey) {
        const bandRect = getCaptionBandRect(curStyle)
        const cacheH = Math.max(1, Math.ceil(bandRect.h * scaleY))
        const cacheKey = `${frameKey}@${previewW}x${cacheH}@${curDoc.language ?? ''}@f${curFontVersion}`
        const cacheCanvas = (captionCacheCanvasRef.current ??= document.createElement('canvas'))
        if (captionCacheKeyRef.current !== cacheKey) {
          if (cacheCanvas.width !== previewW || cacheCanvas.height !== cacheH) {
            cacheCanvas.width = previewW
            cacheCanvas.height = cacheH
          }
          const cctx = cacheCanvas.getContext('2d')
          if (cctx) {
            cctx.clearRect(0, 0, previewW, cacheH)
            cctx.save()
            cctx.scale(scaleX, scaleY)
            cctx.translate(0, -bandRect.y)
            captionCacheHasPixelsRef.current = renderCaptions(cctx, mediaTime, curDoc, curStyle, curTrim, curCues)
            cctx.restore()
            captionCacheKeyRef.current = cacheKey
          }
        }
        if (captionCacheHasPixelsRef.current) ctx.drawImage(cacheCanvas, 0, bandRect.y * scaleY)
      }
    }

    ctx.restore()
  }, [videoEl, poster, sourceWidth, sourceHeight, playbackClock])

  useEffect(() => {
    drawFrame()
  }, [layout, trim, captionDoc, captionStyle, precomputedCues, fontReadyVersion, drawFrame])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    return observePreviewWidth(canvas, (width) => {
      const next = clamp(width, MIN_PREVIEW_W, OUTPUT_WIDTH)
      if (next === previewWidthRef.current) return
      previewWidthRef.current = next
      drawFrame()
    })
  }, [drawFrame])

  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas) canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
    captionCacheKeyRef.current = ''
    if (!videoEl) return
    drawFrame()
    return subscribeVideoFrames(videoEl, drawFrame)
  }, [clipId, videoEl, drawFrame])

  const canDragCaptions =
    !expanded && captionStyle.enabled &&
    Boolean(captionDoc && captionDoc.words.some((w) => !w.deleted)) &&
    Boolean(onCaptionPositionLive && onCaptionPositionCommit)

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    onBackgroundPointerDown?.()
    blurActive(e.currentTarget)
    if (!canDragCaptions || !containerRef.current) return
    const rect = containerRef.current.getBoundingClientRect()
    const clickFracY = (e.clientY - rect.top) / Math.max(1, rect.height)
    // Only capture pointer if grabbing near the caption band (+/- 16% of frame height)
    if (Math.abs(clickFracY - captionStyle.positionY) > 0.16) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    dragStartRef.current = { startClientY: e.clientY, startPosY: captionStyle.positionY, latestPosY: captionStyle.positionY, wasManual: captionStyle.manualPosition }
    setDraggingCaptionY(true)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const container = containerRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    const drag = dragStartRef.current
    if (!drag) {
      const nearBand = canDragCaptions && Math.abs((e.clientY - rect.top) / Math.max(1, rect.height) - captionStyle.positionY) <= 0.16
      if (nearBand !== hoveringCaptionBand) setHoveringCaptionBand(nearBand)
      return
    }
    let nextY = clamp(drag.startPosY + (e.clientY - drag.startClientY) / Math.max(1, rect.height), 0.18, 0.84)
    // Gentle snap to 50% center or 62% split-seam comfort line
    if (Math.abs(nextY - 0.5) < 0.012) nextY = 0.5
    else if (Math.abs(nextY - 0.62) < 0.012) nextY = 0.62
    drag.latestPosY = Number(nextY.toFixed(3))
    if (Math.abs(drag.latestPosY - drag.startPosY) <= 0.001) drag.latestPosY = drag.startPosY
    onCaptionPositionLive?.(drag.latestPosY, drag.wasManual || drag.latestPosY !== drag.startPosY)
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStartRef.current
    if (!drag) return
    dragStartRef.current = null
    setDraggingCaptionY(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    if (drag.latestPosY !== drag.startPosY) onCaptionPositionCommit?.(drag.latestPosY)
  }

  return (
    <div className={expanded ? 'contents' : 'preview-pane preview-output @container'}>
      <div className={cn(
        'flex items-center justify-between text-[12px] text-[var(--text-secondary)]',
        expanded ? 'absolute right-4 top-3 max-w-48 flex-col items-end gap-2' : 'preview-toolbar gap-1'
      )}>
        <span title="1080×1920" className={expanded ? 'tabular-nums text-[var(--text-muted)]' : 'min-w-0 truncate'}>
          {expanded ? 'Clean preview · 1080×1920' : <>9:16<span className="@max-[240px]:hidden"> Preview</span></>}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {!expanded && <select
            aria-label="Platform safe areas"
            title="Shaded areas show where app controls may cover the video. Guides never export."
            value={guide}
            onChange={(event) => {
              setGuide(event.currentTarget.value as Guide)
              event.currentTarget.blur()
            }}
            className="h-7 cursor-pointer rounded border border-[var(--border-strong)] bg-[var(--surface-base)] px-1.5 text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            <option value="Off">Guides off</option>
            <option value="Shorts">Guides · Shorts</option>
            <option value="TikTok">Guides · TikTok</option>
            <option value="Reels">Guides · Reels</option>
          </select>}
          <button type="button" onClick={onToggleExpanded}
            aria-label={expanded ? 'Restore editor' : 'Expand preview'}
            title={expanded ? 'Restore editor (Esc)' : 'Expand for a clean preview without guides or boxes'}
            className={cn('pressable flex h-7 items-center justify-center gap-2 rounded hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]',
              expanded ? 'border border-[var(--border-strong)] px-2' : 'w-7')}>
            {expanded ? <><Minimize2 size={16} strokeWidth={1.5} />Back to editor · Esc</> : <Maximize2 size={16} strokeWidth={1.5} />}
          </button>
        </div>
        {expanded && soloName && (
          <button type="button" onClick={onHearMix} className="max-w-full rounded px-2 py-1 hover:bg-[var(--surface-hover)]">
            <span className="block truncate">{soloName} only</span>
            <span className="text-[var(--accent)]">Hear full mix</span>
          </button>
        )}
      </div>

      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => { if (!dragStartRef.current) setHoveringCaptionBand(false) }}
        title={canDragCaptions ? 'Drag captions vertically to reposition' : undefined}
        className={cn(
          'group/preview relative aspect-[9/16] w-full',
          expanded && 'preview-expanded',
          (draggingCaptionY || hoveringCaptionBand) && 'cursor-ns-resize'
        )}
      >
        {/* Only the picture is clipped, so handles at its edge stay grabbable */}
        <div className="absolute inset-0 overflow-hidden rounded-lg bg-[var(--surface-base)] outline -outline-offset-1 outline-[var(--border-strong)]">
          <canvas ref={canvasRef} className="block h-full w-full" />
        </div>
        {!expanded && overlay}
        {!expanded && guide !== 'Off' && <SafeAreas platform={guide} />}
        {!expanded && (draggingCaptionY || hoveringCaptionBand) && (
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
