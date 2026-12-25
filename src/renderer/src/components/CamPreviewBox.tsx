import { useRef } from 'react'
import type { LayoutConfig, NormalizedRect, PixelRect } from '@shared/types'
import {
  FLOATING_CAM_MAX_WIDTH,
  FLOATING_CAM_MIN_WIDTH,
  OUTPUT_HEIGHT,
  OUTPUT_WIDTH,
  clamp,
  getPipDestRect,
  getSplitDimensions,
  getWideBlurLayoutRects,
  layoutShowsCam,
  resizeCamRect
} from '@shared/layout'
import { arrowDirection, blurActive } from '@renderer/lib/editorKeys'
import { CORNER_HANDLES, ResizeHandles, destRectStyle, useBoxInteraction } from './OverlayBox'

interface CamPreviewBoxProps {
  layout: LayoutConfig
  sourceWidth: number
  sourceHeight: number
  onLiveChange: (next: LayoutConfig) => void
  onCommitChange: (next: LayoutConfig) => void
}

type Kind = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'divider'
type DragPayload = { kind: Kind; layout: LayoutConfig; dest: PixelRect }

const SNAP_PX = 22

function getFloatingDest(layout: LayoutConfig): PixelRect | null {
  if (layout.mode === 'pip') return getPipDestRect(layout)
  return layout.mode === 'wide-blur' ? getWideBlurLayoutRects(layout).cam : null
}

/** Stores where the floating cam sits; its height always follows the source box's shape. */
function withDest(layout: LayoutConfig, x: number, y: number, w: number, h: number): LayoutConfig {
  return layout.mode === 'pip'
    ? { ...layout, pipScale: w / OUTPUT_WIDTH, pipX: (x + w / 2) / OUTPUT_WIDTH, pipY: (y + h / 2) / OUTPUT_HEIGHT }
    : { ...layout, wideBlurCamScale: w / OUTPUT_WIDTH, wideBlurCamX: (x + w / 2) / OUTPUT_WIDTH, wideBlurCamY: y / OUTPUT_HEIGHT }
}

/** Keeps the crop's width and middle, and shows more or less of the cam above and below it. */
function withSplitHeight(layout: LayoutConfig, topHeight: number, srcAspect: number): LayoutConfig {
  const r = layout.facecamRect
  const wanted = (r.w * srcAspect * topHeight) / OUTPUT_WIDTH
  const grown = resizeCamRect({ ...r, y: 0 }, 's', 0, wanted - r.h, srcAspect, 'split')
  const next: NormalizedRect = { ...r, h: grown.h, y: clamp(r.y + (r.h - grown.h) / 2, 0, 1 - grown.h) }
  return { ...layout, facecamRect: next, camBox: next }
}

/** Moves and sizes the cam directly on the 9:16 preview. In Split it drags the line below the cam. */
export function CamPreviewBox({ layout, sourceWidth, sourceHeight, onLiveChange, onCommitChange }: CamPreviewBoxProps) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const srcAspect = sourceWidth / Math.max(1, sourceHeight)

  const apply = (from: LayoutConfig, dest: PixelRect, kind: Kind, dx: number, dy: number, snap: boolean): LayoutConfig => {
    if (kind === 'divider') return withSplitHeight(from, Math.max(2, dest.h + dy), srcAspect)
    if (kind === 'move') {
      let x = clamp(dest.x + dx, 0, OUTPUT_WIDTH - dest.w)
      const y = clamp(dest.y + dy, 0, OUTPUT_HEIGHT - dest.h)
      if (snap && Math.abs(x + dest.w / 2 - OUTPUT_WIDTH / 2) < SNAP_PX) x = (OUTPUT_WIDTH - dest.w) / 2
      return withDest(from, x, y, dest.w, dest.h)
    }
    const west = kind === 'nw' || kind === 'sw'
    const north = kind === 'nw' || kind === 'ne'
    const ratio = dest.h / dest.w
    // The opposite corner stays put, so growth stops where a side meets the frame
    const room = Math.min(
      west ? dest.x + dest.w : OUTPUT_WIDTH - dest.x,
      (north ? dest.y + dest.h : OUTPUT_HEIGHT - dest.y) / ratio,
      OUTPUT_WIDTH * FLOATING_CAM_MAX_WIDTH,
      (OUTPUT_HEIGHT * 0.6) / ratio
    )
    const byX = west ? -dx : dx
    const byY = (north ? -dy : dy) / ratio
    const min = OUTPUT_WIDTH * FLOATING_CAM_MIN_WIDTH
    const w = clamp(dest.w + (Math.abs(byX) >= Math.abs(byY) ? byX : byY), Math.min(min, room), room)
    const h = w * ratio
    return withDest(from, west ? dest.x + dest.w - w : dest.x, north ? dest.y + dest.h - h : dest.y, w, h)
  }

  const { latestRef, startDrag, markKeyEdit, commitKey, pointerHandlers } = useBoxInteraction<DragPayload, LayoutConfig>({
    latest: layout,
    containerRef: rootRef,
    onMove: (drag, dxPx, dyPx) =>
      onLiveChange(apply(drag.layout, drag.dest, drag.kind, (dxPx / Math.max(1, drag.boxW)) * OUTPUT_WIDTH, (dyPx / Math.max(1, drag.boxH)) * OUTPUT_HEIGHT, true)),
    onCommit: onCommitChange
  })

  const start = (e: React.PointerEvent, kind: Kind, dest: PixelRect): void => {
    startDrag(e, { kind, layout: latestRef.current, dest }, () => blurActive())
  }

  const onKey = (e: React.KeyboardEvent, dest: PixelRect): void => {
    const dir = arrowDirection(e)
    if (!dir || (layout.mode === 'split' && dir[1] === 0)) return
    e.preventDefault()
    e.stopPropagation()
    const kind: Kind = layout.mode === 'split' ? 'divider' : e.shiftKey ? 'se' : 'move'
    const step = 16
    // Shift + up or left shrinks, Shift + down or right grows
    const [dx, dy] = kind === 'se' ? [(dir[0] + dir[1]) * step, 0] : [dir[0] * step, dir[1] * step]
    markKeyEdit()
    onLiveChange(apply(layout, dest, kind, dx, dy, false))
  }

  // The mouse must not leave focus here, or the arrow keys stop stepping frames
  const keyHandlers = {
    onKeyUp: commitKey,
    onBlur: commitKey,
    onMouseDown: (e: React.MouseEvent) => e.preventDefault()
  }

  if (!layoutShowsCam(layout)) return null

  if (layout.mode === 'split') {
    const { topHeight } = getSplitDimensions(layout.splitRatio)
    const dest: PixelRect = { x: 0, y: 0, w: OUTPUT_WIDTH, h: topHeight }
    return (
      <div ref={rootRef} className="pointer-events-none absolute inset-0">
        <div
          data-arrow-keys=""
          role="separator"
          aria-orientation="horizontal"
          aria-label="Line between cam and gameplay. Up and down arrow keys move it."
          aria-valuenow={Math.round((topHeight / OUTPUT_HEIGHT) * 100)}
          aria-valuemin={22}
          aria-valuemax={60}
          tabIndex={0}
          title="Drag to make the cam taller or shorter"
          {...keyHandlers}
          onKeyDown={(e) => onKey(e, dest)}
          onPointerDown={(e) => start(e, 'divider', dest)}
          {...pointerHandlers}
          style={{ top: `${(topHeight / OUTPUT_HEIGHT) * 100}%` }}
          className="group pointer-events-auto absolute inset-x-0 z-10 flex h-4 -translate-y-1/2 cursor-ns-resize items-center justify-center outline-none"
        >
          <span className="pointer-events-none absolute inset-x-0 h-0.5 bg-transparent opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 group-hover:bg-[var(--facecam)] group-focus-visible:bg-[var(--facecam)] group-active:bg-[var(--facecam)]" />
          <span className="pointer-events-none relative h-1.5 w-8 rounded-sm border border-black/60 bg-[var(--facecam)] opacity-80 group-focus-visible:opacity-100 group-hover/preview:opacity-100" />
        </div>
      </div>
    )
  }

  const dest = getFloatingDest(layout)
  if (!dest) return null
  return (
    <div ref={rootRef} className="pointer-events-none absolute inset-0">
      <div
        data-arrow-keys=""
        role="group"
        tabIndex={0}
        aria-label="Cam on the Short. Arrow keys move it, Shift and arrow keys resize it."
        {...keyHandlers}
        onKeyDown={(e) => onKey(e, dest)}
        onPointerDown={(e) => start(e, 'move', dest)}
        {...pointerHandlers}
        style={destRectStyle(dest, { '--frame': 'var(--facecam)' } as React.CSSProperties)}
        className="crop-frame group pointer-events-auto absolute z-10 cursor-move outline-none [&:not(:focus-visible)]:group-[:not(:hover)]/preview:border-transparent [&:not(:focus-visible)]:group-[:not(:hover)]/preview:shadow-none"
      >
        <ResizeHandles
          handles={CORNER_HANDLES}
          colorVar="var(--facecam)"
          size="sm"
          handleClassName="opacity-0 group-focus-visible:opacity-100 group-hover/preview:opacity-100"
          onStart={(e, corner) => start(e, corner, dest)}
          pointerHandlers={pointerHandlers}
        />
      </div>
    </div>
  )
}
