import { memo, useEffect, useRef, useState } from 'react'
import type { LayoutConfig, NormalizedRect } from '@shared/types'
import { clamp, getTargetAspect, resizeCamRect, snapRectPosition, type BoxHandle } from '@shared/layout'
import { resizeFreeRect } from '@shared/hud'
import { cn } from '@renderer/lib/cn'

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

type DragTarget = {
  region: Region
  kind: 'move' | BoxHandle
  startClientX: number
  startClientY: number
  startRect: NormalizedRect
  /** Every move is computed from here, so the gameplay box can't drift while the cam is resized */
  startLayout: LayoutConfig
  boxWidth: number
  boxHeight: number
  moved: boolean
}

export const CropCanvas = memo(function CropCanvas({
  clipId,
  poster,
  videoEl,
  paused = false,
  sourceWidth,
  sourceHeight,
  layout,
  showHint,
  suggestedCamera = null,
  onLiveChange,
  onCommitChange,
  selectedHudId,
  onSelectHud,
  onRemoveHud
}: CropCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<DragTarget | null>(null)
  const keyEditRef = useRef(false)
  const latestLayoutRef = useRef(layout)
  latestLayoutRef.current = layout

  const [guides, setGuides] = useState<{ x?: number; y?: number }>({})
  const [activeRegion, setActiveRegion] = useState<Region | null>(null)
  const [boxSize, setBoxSize] = useState<{ width: number; height: number } | null>(null)

  const srcAspect = sourceWidth / Math.max(1, sourceHeight)

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return

    const updateSize = () => {
      const rect = stage.getBoundingClientRect()
      const maxW = Math.min(720, Math.max(160, rect.width - 32))
      const maxH = Math.max(140, rect.height - 64)
      if (maxW <= 0 || maxH <= 0) return

      let width = maxW
      let height = width / srcAspect
      if (height > maxH) {
        height = maxH
        width = height * srcAspect
      }
      setBoxSize({
        width: Math.max(120, Math.round(width)),
        height: Math.max(100, Math.round(height))
      })
    }

    updateSize()
    const observer = new ResizeObserver(updateSize)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [srcAspect])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    if (!videoEl) {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      return
    }
    if (paused) return

    let active = true
    let vfcHandle: number | null = null
    const hasRvfc = typeof videoEl.requestVideoFrameCallback === 'function'

    const draw = () => {
      const frame = videoEl.readyState >= 2 ? videoEl : poster
      if (!active || !frame) return
      const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
      const targetW = boxSize
        ? Math.max(320, Math.min(1440, Math.round(boxSize.width * dpr)))
        : 960
      const targetH = Math.max(180, Math.min(1080, Math.round(targetW / srcAspect)))
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }
      ctx.drawImage(frame, 0, 0, canvas.width, canvas.height)
    }

    const ensureRvfc = () => {
      if (!active || !hasRvfc || vfcHandle !== null) return
      vfcHandle = videoEl.requestVideoFrameCallback(() => {
        vfcHandle = null
        draw()
        ensureRvfc()
      })
    }

    const onEvent = () => draw()
    const onPlayEvent = () => ensureRvfc()
    videoEl.addEventListener('loadeddata', onEvent)
    videoEl.addEventListener('canplay', onEvent)
    videoEl.addEventListener('seeked', onEvent)
    if (!hasRvfc) {
      videoEl.addEventListener('timeupdate', onEvent)
    }
    videoEl.addEventListener('play', onPlayEvent)
    videoEl.addEventListener('playing', onPlayEvent)
    draw()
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
  }, [clipId, poster, videoEl, paused, boxSize, srcAspect])

  const startDrag = (
    e: React.PointerEvent,
    region: Region,
    rect: NormalizedRect,
    kind: DragTarget['kind']
  ) => {
    e.preventDefault()
    e.stopPropagation()
    if (document.activeElement instanceof HTMLElement && document.activeElement !== e.currentTarget) {
      document.activeElement.blur()
    }
    const el = containerRef.current
    if (!el) return
    const bounds = el.getBoundingClientRect()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    setActiveRegion(region)
    onSelectHud(region.startsWith('hud:') ? region.slice(4) : null)
    if (region.startsWith('hud:')) {
      ;(e.currentTarget as HTMLElement).closest<HTMLElement>('[data-crop-box]')?.focus({ preventScroll: true })
    }

    dragRef.current = {
      region,
      kind,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startRect: { ...rect },
      startLayout: latestLayoutRef.current,
      boxWidth: bounds.width,
      boxHeight: bounds.height,
      moved: false
    }
  }

  const handlePointerMove = (e: React.PointerEvent) => {
    e.stopPropagation()
    const drag = dragRef.current
    if (!drag) return

    const dxPx = e.clientX - drag.startClientX
    const dyPx = e.clientY - drag.startClientY
    if (!drag.moved && Math.hypot(dxPx, dyPx) < 2) return
    drag.moved = true

    const dx = dxPx / Math.max(1, drag.boxWidth)
    const dy = dyPx / Math.max(1, drag.boxHeight)
    const cur = drag.startLayout

    let nextRect: NormalizedRect
    if (drag.kind === 'move') {
      const moved: NormalizedRect = {
        ...drag.startRect,
        x: clamp(drag.startRect.x + dx, 0, 1 - drag.startRect.w),
        y: clamp(drag.startRect.y + dy, 0, 1 - drag.startRect.h)
      }
      const snapped = snapRectPosition(moved)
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

      const anchorRight = drag.kind === 'nw' || drag.kind === 'sw'
      const anchorBottom = drag.kind === 'nw' || drag.kind === 'ne'

      const rawX = anchorRight ? drag.startRect.x + drag.startRect.w - newW : drag.startRect.x
      const rawY = anchorBottom ? drag.startRect.y + drag.startRect.h - newH : drag.startRect.y

      nextRect = {
        x: clamp(rawX, 0, 1 - newW),
        y: clamp(rawY, 0, 1 - newH),
        w: newW,
        h: newH
      }
      setGuides({})
    }

    const updated: LayoutConfig =
      drag.region === 'facecam'
        ? { ...cur, facecamRect: nextRect, camBox: nextRect }
        : drag.region === 'gameplay'
          ? { ...cur, gameplayRect: nextRect, gameplayBox: nextRect }
          : {
              ...cur,
              hudCutouts: cur.hudCutouts?.map((c) =>
                `hud:${c.id}` === drag.region ? { ...c, source: nextRect } : c
              )
            }

    onLiveChange(updated)
  }

  const handlePointerUp = (e: React.PointerEvent) => {
    e.stopPropagation()
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    setGuides({})
    setActiveRegion(null)
    if (drag.moved) {
      onCommitChange(latestLayoutRef.current)
    }
  }

  const showGameplay =
    layout.mode === 'split' ||
    layout.mode === 'pip' ||
    layout.mode === 'wide-blur' ||
    layout.mode === 'full'
  const showFacecam =
    layout.mode === 'split' ||
    layout.mode === 'pip' ||
    (layout.mode === 'wide-blur' && layout.wideBlurShowCam !== false)

  /** Arrow keys move the cam box, Shift + arrow keys resize it. */
  const handleCamKey = (e: React.KeyboardEvent): void => {
    const dir = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as const)[
      e.key as 'ArrowLeft'
    ]
    if (!dir) return
    e.preventDefault()
    e.stopPropagation()
    const [dx, dy] = [dir[0] * 0.005, dir[1] * 0.005]
    const r = layout.facecamRect
    const next = e.shiftKey
      ? resizeCamRect(r, dx !== 0 ? 'e' : 's', dx, dy, srcAspect, layout.mode)
      : { ...r, x: clamp(r.x + dx, 0, 1 - r.w), y: clamp(r.y + dy, 0, 1 - r.h) }
    keyEditRef.current = true
    onLiveChange({ ...layout, facecamRect: next, camBox: next })
  }

  /** One undo step per key press, however long the key is held */
  const commitCamKey = (): void => {
    if (!keyEditRef.current) return
    keyEditRef.current = false
    onCommitChange(latestLayoutRef.current)
  }

  const renderBox = (
    region: Region,
    rect: NormalizedRect,
    label: string,
    colorVar: string
  ) => {
    const hudId = region.startsWith('hud:') ? region.slice(4) : null
    const isCam = region === 'facecam'
    const isActive = activeRegion === region || (hudId !== null && hudId === selectedHudId)
    const handles: BoxHandle[] = isCam
      ? ['n', 'e', 's', 'w', 'nw', 'ne', 'sw', 'se']
      : ['nw', 'ne', 'sw', 'se']
    return (
      <div
        key={region}
        data-crop-box
        data-arrow-keys={isCam ? '' : undefined}
        tabIndex={hudId || isCam ? 0 : undefined}
        role={hudId || isCam ? 'group' : undefined}
        aria-label={
          hudId
            ? `${label} source area. Press Delete to remove it.`
            : isCam
              ? 'Cam area on the source. Arrow keys move it, Shift and arrow keys resize it.'
              : undefined
        }
        onFocus={hudId ? () => onSelectHud(hudId) : undefined}
        onKeyDown={
          hudId
            ? (e) => {
                if (e.key !== 'Delete' && e.key !== 'Backspace') return
                e.preventDefault()
                e.stopPropagation()
                onRemoveHud(hudId)
              }
            : isCam
              ? handleCamKey
              : undefined
        }
        onKeyUp={isCam ? commitCamKey : undefined}
        onBlur={isCam ? commitCamKey : undefined}
        // The mouse must not leave focus here, or the arrow keys stop stepping frames
        onMouseDown={isCam ? (e) => e.preventDefault() : undefined}
        onPointerDown={(e) => startDrag(e, region, rect, 'move')}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        style={{
          left: `${rect.x * 100}%`,
          top: `${rect.y * 100}%`,
          width: `${rect.w * 100}%`,
          height: `${rect.h * 100}%`,
          borderColor: colorVar
        }}
        className={cn(
          'absolute cursor-move border-2 bg-transparent',
          hudId ? (isActive ? 'z-30' : 'z-20') : isCam || isActive ? 'z-20' : 'z-10'
        )}
      >
        <span
          style={{ backgroundColor: colorVar }}
          className="pointer-events-none absolute left-1 top-1 rounded px-1.5 py-0.5 text-[12px] font-semibold leading-none text-black"
        >
          {label}
        </span>

        {handles.map((corner) => (
          <div
            key={corner}
            onPointerDown={(e) => startDrag(e, region, rect, corner)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className={cn(
              'absolute flex items-center justify-center',
              corner.length === 2 && 'size-6',
              corner === 'n' && 'inset-x-3 -top-1.5 h-3 cursor-ns-resize',
              corner === 's' && 'inset-x-3 -bottom-1.5 h-3 cursor-ns-resize',
              corner === 'w' && 'inset-y-3 -left-1.5 w-3 cursor-ew-resize',
              corner === 'e' && 'inset-y-3 -right-1.5 w-3 cursor-ew-resize',
              corner === 'nw' && '-left-3 -top-3 cursor-nwse-resize',
              corner === 'ne' && '-right-3 -top-3 cursor-nesw-resize',
              corner === 'sw' && '-bottom-3 -left-3 cursor-nesw-resize',
              corner === 'se' && '-bottom-3 -right-3 cursor-nwse-resize'
            )}
          >
            <span
              style={corner.length === 2 ? { borderColor: colorVar } : { backgroundColor: colorVar }}
              className={cn(
                'pointer-events-none rounded-[2px]',
                corner.length === 2
                  ? 'size-3 border-2 bg-[var(--surface-base)]'
                  : corner === 'n' || corner === 's'
                    ? 'h-1 w-4'
                    : 'h-4 w-1'
              )}
            />
          </div>
        ))}
      </div>
    )
  }

  return (
    <div ref={stageRef} className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center p-4">
      <div
        style={boxSize ? { width: `${boxSize.width}px` } : undefined}
        className="mb-2 flex w-full max-w-[720px] items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)]"
      >
        <span
          title={`Source (${sourceWidth}×${sourceHeight})`}
          className="min-w-0 truncate tabular-nums"
        >
          Source ({sourceWidth}×{sourceHeight})
        </span>
        {showHint && layout.mode !== 'blur' && (
          <span className="shrink-0 text-[var(--text-muted)]">Drag frames to crop</span>
        )}
      </div>

      {/* Outer box matches exact source aspect ratio and has NO overflow-hidden so corner handles stay grabbable */}
      <div
        ref={containerRef}
        onPointerDown={() => {
          onSelectHud(null)
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
        }}
        style={
          boxSize
            ? { width: `${boxSize.width}px`, height: `${boxSize.height}px` }
            : { aspectRatio: `${sourceWidth} / ${Math.max(1, sourceHeight)}` }
        }
        className="relative w-full max-w-[720px]"
      >
        <div className="h-full w-full overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-base)]">
          <canvas ref={canvasRef} className="block h-full w-full" />
          {layout.mode !== 'blur' && (
            <div className="pointer-events-none absolute inset-0 rounded-lg bg-black/25" />
          )}
        </div>

        {guides.x !== undefined && (
          <div
            style={{ left: `${guides.x * 100}%` }}
            className="pointer-events-none absolute inset-y-0 z-30 w-px bg-[var(--accent)]/80"
          />
        )}
        {guides.y !== undefined && (
          <div
            style={{ top: `${guides.y * 100}%` }}
            className="pointer-events-none absolute inset-x-0 z-30 h-px bg-[var(--accent)]/80"
          />
        )}

        {showGameplay && renderBox('gameplay', layout.gameplayRect, 'Gameplay', 'var(--accent)')}
        {showFacecam && renderBox('facecam', layout.facecamRect, 'Cam', 'var(--facecam)')}

        {suggestedCamera && (
          <div
            style={{
              left: `${suggestedCamera.x * 100}%`,
              top: `${suggestedCamera.y * 100}%`,
              width: `${suggestedCamera.w * 100}%`,
              height: `${suggestedCamera.h * 100}%`,
              borderColor: 'var(--facecam)'
            }}
            className="pointer-events-none absolute z-20 border-2 border-dashed bg-[var(--facecam)]/10"
          >
            <span className="absolute bottom-1 right-1 whitespace-nowrap rounded border border-[var(--facecam)] bg-[var(--surface-base)]/90 px-1.5 py-0.5 text-[12px] font-medium leading-none text-[var(--text-primary)]">
              Cam?
            </span>
          </div>
        )}

        {(layout.hudCutouts ?? []).map((c, i) =>
          renderBox(`hud:${c.id}`, c.source, `HUD ${i + 1}`, 'var(--hud)')
        )}

        {layout.mode === 'blur' && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
            <span className="rounded bg-black/70 px-2.5 py-1 text-[12px] text-[var(--text-primary)]">
              Full source frame centered over blurred background
            </span>
          </div>
        )}
      </div>
    </div>
  )
})
