import { memo, useCallback, useEffect, useId, useRef, useState } from 'react'
import type { LayoutConfig, NormalizedRect } from '@shared/types'
import { clamp, getTargetAspect, layoutShowsCam, resizeCamRect, snapRectPosition, type BoxHandle } from '@shared/layout'
import { resizeFreeRect } from '@shared/hud'
import { blurActive, boxStep } from '@renderer/lib/editorKeys'
import { cn } from '@renderer/lib/cn'
import { observePreviewWidth } from '@renderer/lib/previewSize'
import { subscribeVideoFrames } from '@renderer/lib/videoFrames'
import { MAGNIFICATION } from '../lib/cropLens'
import { CropLens } from './CropLens'
import { ALL_HANDLES, CORNER_HANDLES, ResizeHandles, normRectStyle, useBoxInteraction } from './OverlayBox'

interface CropCanvasProps {
  clipId: string
  poster?: HTMLImageElement | null
  videoEl: HTMLVideoElement | null
  paused?: boolean
  sourceWidth: number
  sourceHeight: number
  layout: LayoutConfig
  showHint: boolean
  /** Pending cam suggestion shown as a dashed outline until applied or dismissed */
  suggestedCamera?: NormalizedRect | null
  onLiveChange: (next: LayoutConfig) => void
  onCommitChange: (next: LayoutConfig) => void
  selectedHudId: string | null
  onSelectHud: (id: string | null) => void
  onRemoveHud: (id: string) => void
}

/** 'hud:<id>' is one HUD cutout's source box */
type Region = 'gameplay' | 'facecam' | `hud:${string}`

type DragPayload = {
  region: Region
  kind: 'move' | BoxHandle
  startRect: NormalizedRect
  /** Every move is computed from here, so the gameplay box can't drift while the cam is resized */
  startLayout: LayoutConfig
}

export const CropCanvas = memo(function CropCanvas({
  clipId, poster, videoEl, paused = false, sourceWidth, sourceHeight, layout, showHint,
  suggestedCamera = null, onLiveChange, onCommitChange, selectedHudId, onSelectHud, onRemoveHud
}: CropCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({})
  const [activeRegion, setActiveRegion] = useState<Region | null>(null)
  const [lens, setLens] = useState<{ region: Region; handle: BoxHandle; along: number } | null>(null)
  const hideTimer = useRef<number | undefined>(undefined)
  const hideLens = useCallback(() => {
    window.clearTimeout(hideTimer.current)
    setLens(null)
  }, [])
  useEffect(() => {
    hideLens()
    window.addEventListener('blur', hideLens)
    return () => {
      window.clearTimeout(hideTimer.current)
      window.removeEventListener('blur', hideLens)
    }
  }, [clipId, paused, layout.mode, videoEl, hideLens])

  useEffect(() => {
    // Looping and skipping cuts seek the video while the pointer is still down.
    if (!videoEl || activeRegion) return
    videoEl.addEventListener('play', hideLens)
    videoEl.addEventListener('seeking', hideLens)
    return () => {
      videoEl.removeEventListener('play', hideLens)
      videoEl.removeEventListener('seeking', hideLens)
    }
  }, [activeRegion, videoEl, hideLens])

  const outsideId = useId()
  const srcAspect = sourceWidth / Math.max(1, sourceHeight)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    if (!videoEl) {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      return
    }
    if (paused) return

    let pixelWidth = 0
    const draw = () => {
      const frame = videoEl.readyState >= 2 ? videoEl : poster
      if (!frame || !pixelWidth) return
      const frameWidth = 'videoWidth' in frame ? frame.videoWidth : frame.naturalWidth
      if (!frameWidth) return
      // Drawing more pixels than the decoded frame contains adds no detail.
      const targetW = Math.min(pixelWidth, frameWidth)
      const targetH = Math.max(1, Math.round(targetW / srcAspect))
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }
      ctx.drawImage(frame, 0, 0, canvas.width, canvas.height)
    }

    const stopObserving = observePreviewWidth(canvas, (width) => {
      pixelWidth = width
      draw()
    })
    const stopFrames = subscribeVideoFrames(videoEl, draw)
    return () => {
      stopObserving()
      stopFrames()
    }
  }, [clipId, poster, videoEl, paused, srcAspect])

  const adjustBox = (drag: DragPayload, dx: number, dy: number, snap: boolean) => {
    const cur = drag.startLayout
    let nextRect: NormalizedRect
    if (drag.kind === 'move') {
      const moved: NormalizedRect = {
        ...drag.startRect,
        x: clamp(drag.startRect.x + dx, 0, 1 - drag.startRect.w),
        y: clamp(drag.startRect.y + dy, 0, 1 - drag.startRect.h)
      }
      const snapped = snap ? snapRectPosition(moved) : { rect: moved, guides: {} }
      nextRect = snapped.rect
      setGuides(snapped.guides)
    } else if (drag.region === 'facecam') {
      nextRect = resizeCamRect(drag.startRect, drag.kind, dx, dy, srcAspect, cur.mode)
      setGuides({})
    } else if (drag.region !== 'gameplay') {
      nextRect = resizeFreeRect(drag.startRect, drag.kind as 'nw' | 'ne' | 'sw' | 'se', dx, dy)
      setGuides({})
    } else {
      const targetAspect = getTargetAspect(cur.mode, drag.region, cur.splitRatio, cur)
      const signY = drag.kind === 'nw' || drag.kind === 'ne' ? -1 : 1
      const signX = drag.kind === 'nw' || drag.kind === 'sw' ? -1 : 1
      const deltaFromY = dy * signY
      const deltaFromX = (dx * signX * srcAspect) / targetAspect
      const deltaH = Math.abs(deltaFromY) >= Math.abs(deltaFromX) ? deltaFromY : deltaFromX

      let newH = clamp(drag.startRect.h + deltaH, 0.12, 1)
      let newW = (newH * targetAspect) / srcAspect
      if (newW > 1) {
        newW = 1
        newH = (newW * srcAspect) / targetAspect
      }
      const rawX = drag.kind === 'nw' || drag.kind === 'sw' ? drag.startRect.x + drag.startRect.w - newW : drag.startRect.x
      const rawY = drag.kind === 'nw' || drag.kind === 'ne' ? drag.startRect.y + drag.startRect.h - newH : drag.startRect.y
      nextRect = { x: clamp(rawX, 0, 1 - newW), y: clamp(rawY, 0, 1 - newH), w: newW, h: newH }
      setGuides({})
    }

    onLiveChange(
      drag.region === 'facecam'
        ? { ...cur, facecamRect: nextRect, camBox: nextRect }
        : drag.region === 'gameplay'
          ? { ...cur, gameplayRect: nextRect, gameplayBox: nextRect }
          : { ...cur, hudCutouts: cur.hudCutouts?.map((c) => (`hud:${c.id}` === drag.region ? { ...c, source: nextRect } : c)) }
    )
  }

  const { latestRef, startDrag, markKeyEdit, commitKey, pointerHandlers } = useBoxInteraction<DragPayload, LayoutConfig>({
    latest: layout,
    containerRef,
    dragScale: (drag, event) => event.altKey && drag.kind !== 'move' ? 1 / MAGNIFICATION : 1,
    onMove: (drag, dxPx, dyPx) => adjustBox(drag, dxPx / Math.max(1, drag.boxW), dyPx / Math.max(1, drag.boxH), true),
    onCommit: onCommitChange,
    onEnd: () => {
      setGuides({})
      hideLens()
      setActiveRegion(null)
    }
  })

  const beginDrag = (e: React.PointerEvent, region: Region, rect: NormalizedRect, kind: DragPayload['kind']) => {
    blurActive(e.currentTarget)
    startDrag(
      e,
      { region, kind, startRect: { ...rect }, startLayout: latestRef.current },
      (el) => {
        hideLens()
        if (kind !== 'move') {
          const bounds = el.getBoundingClientRect()
          const along = kind === 'n' || kind === 's'
            ? (e.clientX - bounds.left) / bounds.width
            : (e.clientY - bounds.top) / bounds.height
          setLens({ region, handle: kind, along: clamp(along, 0, 1) })
        }
        setActiveRegion(region)
        onSelectHud(region.startsWith('hud:') ? region.slice(4) : null)
        if (region.startsWith('hud:')) el.closest<HTMLElement>('[data-crop-box]')?.focus({ preventScroll: true })
      }
    )
  }

  const handleBoxKey = (e: React.KeyboardEvent, region: Region, rect: NormalizedRect) => {
    if (region.startsWith('hud:') && (e.key === 'Delete' || e.key === 'Backspace')) {
      e.preventDefault()
      e.stopPropagation()
      onRemoveHud(region.slice(4))
      return
    }
    const step = boxStep(e)
    if (!step) return
    const kind = !e.shiftKey ? 'move' : region !== 'facecam' ? 'se' : step.dx ? 'e' : 's'
    hideLens()
    if (kind !== 'move') {
      setLens({ region, handle: kind, along: 0.5 })
      step.dx = Math.sign(step.dx) * 2 / sourceWidth
      step.dy = Math.sign(step.dy) * 2 / sourceHeight
    }
    markKeyEdit()
    adjustBox({ region, startRect: rect, startLayout: layout, kind }, step.dx, step.dy, false)
  }

  const renderBox = (region: Region, rect: NormalizedRect, label: string, colorVar: string) => {
    const hudId = region.startsWith('hud:') ? region.slice(4) : null
    const isCam = region === 'facecam'
    const isActive = activeRegion === region || (hudId !== null && hudId === selectedHudId)
    return (
      <div
        key={region}
        data-crop-box
        data-arrow-keys
        tabIndex={0}
        role="group"
        aria-label={label + ' source area. Arrows move it. Shift and arrows resize it.' + (hudId ? ' Delete removes it.' : '')}
        onFocus={hudId ? () => onSelectHud(hudId) : undefined}
        onKeyDown={(e) => handleBoxKey(e, region, rect)}
        onKeyUp={() => {
          commitKey()
          if (lens && !activeRegion) {
            window.clearTimeout(hideTimer.current)
            hideTimer.current = window.setTimeout(hideLens, 600)
          }
        }}
        onBlur={() => {
          commitKey()
          hideLens()
        }}
        // The mouse must not leave focus here, or the arrow keys stop stepping frames
        onMouseDown={!hudId ? (e) => e.preventDefault() : undefined}
        onPointerDown={(e) => beginDrag(e, region, rect, 'move')}
        {...pointerHandlers}
        style={normRectStyle(rect, { '--frame': colorVar } as React.CSSProperties)}
        className={cn(
          'crop-frame absolute cursor-move',
          hudId ? (isActive ? 'z-30' : 'z-20') : isCam || isActive ? 'z-20' : 'z-10'
        )}
      >
        <span
          style={{ backgroundColor: colorVar }}
          className={cn(
            'pointer-events-none absolute whitespace-nowrap rounded px-1.5 py-0.5 text-[12px] font-semibold leading-none text-black',
            // Cameras and cutouts are small, so their label sits outside and leaves the picture visible
            region === 'gameplay' || (rect.y < 0.08 && rect.y + rect.h > 0.92) ? 'left-1.5 top-1.5' : rect.y + rect.h > 0.92 ? '-right-1 bottom-[calc(100%+7px)]' : '-right-1 top-[calc(100%+7px)]'
          )}
        >
          {label}
        </span>
        {lens?.region === region && !paused && (
          <CropLens source={containerRef} video={videoEl} poster={poster} width={sourceWidth} height={sourceHeight}
            rect={rect} handle={lens.handle} along={lens.along} label={label} color={colorVar} />
        )}
        <ResizeHandles
          handles={isCam ? ALL_HANDLES : CORNER_HANDLES}
          colorVar={colorVar}
          size="lg"
          activeHandle={lens?.region === region ? lens.handle : undefined}
          onStart={(e, handle) => beginDrag(e, region, rect, handle)}
          pointerHandlers={pointerHandlers}
        />
      </div>
    )
  }

  // Everything outside these areas is darkened, because it won't be in the Short
  const kept = [
    layout.gameplayRect,
    ...(layoutShowsCam(layout) ? [layout.facecamRect] : []),
    ...(layout.hudCutouts ?? []).map((c) => c.source)
  ]

  return (
    <>
      <div className="preview-toolbar flex items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)]">
        <span title={`${sourceWidth}×${sourceHeight}`} className="truncate">Original</span>
        {showHint && layout.mode !== 'blur' && (
          <span className="truncate text-[var(--text-muted)]">Drag frames to crop</span>
        )}
      </div>

      {/* Outer box matches exact source aspect ratio and has NO overflow-hidden so corner handles stay grabbable */}
      <div
        ref={containerRef}
        onPointerDown={() => {
          onSelectHud(null)
          blurActive()
        }}
        className="relative aspect-[var(--preview-aspect)] w-full"
      >
        <div className="absolute inset-0 overflow-hidden rounded-lg bg-[var(--surface-base)] outline -outline-offset-1 outline-[var(--border-hairline)]">
          <canvas ref={canvasRef} className="block h-full w-full" />
          {layout.mode !== 'blur' && (
            <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full">
              <mask id={outsideId}>
                <rect width="100%" height="100%" fill="#fff" />
                {kept.map((rect, i) => (
                  <rect key={i} x={`${rect.x * 100}%`} y={`${rect.y * 100}%`} width={`${rect.w * 100}%`} height={`${rect.h * 100}%`} />
                ))}
              </mask>
              <rect width="100%" height="100%" fillOpacity=".6" mask={`url(#${outsideId})`} />
            </svg>
          )}
        </div>

        {guides.x !== undefined && (
          <div style={{ left: `${guides.x * 100}%` }} className="pointer-events-none absolute inset-y-0 z-30 w-px bg-[var(--accent)]/80" />
        )}
        {guides.y !== undefined && (
          <div style={{ top: `${guides.y * 100}%` }} className="pointer-events-none absolute inset-x-0 z-30 h-px bg-[var(--accent)]/80" />
        )}

        {layout.mode !== 'blur' && renderBox('gameplay', layout.gameplayRect, 'Gameplay', 'var(--accent)')}
        {layoutShowsCam(layout) && renderBox('facecam', layout.facecamRect, 'Cam', 'var(--facecam)')}

        {suggestedCamera && (
          <div
            style={normRectStyle(suggestedCamera, { borderColor: 'var(--facecam)' })}
            className="pointer-events-none absolute z-20 border-2 border-dashed bg-[var(--facecam)]/10"
          >
            <span className="absolute bottom-1 right-1 whitespace-nowrap rounded border border-[var(--facecam)] bg-[var(--surface-base)]/90 px-1.5 py-0.5 text-[12px] font-medium leading-none text-[var(--text-primary)]">
              Cam?
            </span>
          </div>
        )}

        {(layout.hudCutouts ?? []).map((c, i) => renderBox(`hud:${c.id}`, c.source, `Cutout ${i + 1}`, 'var(--hud)'))}
      </div>
    </>
  )
})
