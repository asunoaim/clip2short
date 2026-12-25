import { useRef } from 'react'
import type { HudCutout, LayoutConfig } from '@shared/types'
import { OUTPUT_HEIGHT, OUTPUT_WIDTH, clamp } from '@shared/layout'
import { HUD_MIN_WIDTH, clampHudPlacement, getHudDestRect } from '@shared/hud'
import { boxStep } from '@renderer/lib/editorKeys'
import { cn } from '@renderer/lib/cn'
import { CORNER_HANDLES, ResizeHandles, destRectStyle, useBoxInteraction } from './OverlayBox'

interface HudPreviewBoxesProps {
  layout: LayoutConfig
  sourceWidth: number
  sourceHeight: number
  selectedId: string | null
  onSelect: (id: string | null) => void
  onLiveChange: (next: LayoutConfig) => void
  onCommitChange: (next: LayoutConfig) => void
  onRemove: (id: string) => void
}

type DragPayload = {
  id: string
  kind: 'move' | 'nw' | 'ne' | 'sw' | 'se'
  start: HudCutout
}

const SNAP = 0.02

/** Drag and resize handles for HUD cutouts on the 9:16 preview. */
export function HudPreviewBoxes({
  layout, sourceWidth, sourceHeight, selectedId, onSelect, onLiveChange, onCommitChange, onRemove
}: HudPreviewBoxesProps) {
  const rootRef = useRef<HTMLDivElement | null>(null)

  const { latestRef, startDrag, markKeyEdit, commitKey, pointerHandlers } = useBoxInteraction<DragPayload, LayoutConfig>({
    latest: layout,
    containerRef: rootRef,
    onCommit: onCommitChange,
    onMove: (drag, dxPx, dyPx) => {
      const dx = dxPx / Math.max(1, drag.boxW)
      const dy = dyPx / Math.max(1, drag.boxH)
      let next: HudCutout
      if (drag.kind === 'move') {
        const cx = drag.start.cx + dx
        next = clampHudPlacement(
          { ...drag.start, cx: Math.abs(cx - 0.5) < SNAP ? 0.5 : cx, cy: drag.start.cy + dy },
          sourceWidth,
          sourceHeight
        )
      } else {
        const west = drag.kind === 'nw' || drag.kind === 'sw'
        const north = drag.kind === 'nw' || drag.kind === 'ne'
        const dest = getHudDestRect(drag.start, sourceWidth, sourceHeight)
        const ratio = dest.h / dest.w
        // The opposite corner stays put, so growth stops where that side meets the frame
        const roomW = west ? (dest.x + dest.w) / OUTPUT_WIDTH : 1 - dest.x / OUTPUT_WIDTH
        const roomH = north ? dest.y + dest.h : OUTPUT_HEIGHT - dest.y
        const width = clamp(
          drag.start.width + (west ? -dx : dx),
          HUD_MIN_WIDTH,
          Math.max(HUD_MIN_WIDTH, Math.min(roomW, roomH / ratio / OUTPUT_WIDTH))
        )
        const w = width * OUTPUT_WIDTH
        const h = w * ratio
        next = {
          ...drag.start,
          width,
          cx: (west ? dest.x + dest.w - w / 2 : dest.x + w / 2) / OUTPUT_WIDTH,
          cy: (north ? dest.y + dest.h - h / 2 : dest.y + h / 2) / OUTPUT_HEIGHT
        }
      }
      const cur = latestRef.current
      onLiveChange({
        ...cur,
        hudCutouts: cur.hudCutouts?.map((c) => (c.id === drag.id ? { ...c, cx: next.cx, cy: next.cy, width: next.width } : c))
      })
    }
  })

  const beginDrag = (e: React.PointerEvent, cutout: HudCutout, kind: DragPayload['kind']): void => {
    startDrag(
      e,
      { id: cutout.id, kind, start: clampHudPlacement(cutout, sourceWidth, sourceHeight) },
      (el) => {
        // Focus belongs to the box, so Delete works right after a click
        el.closest<HTMLElement>('[data-hud-box]')?.focus({ preventScroll: true })
        onSelect(cutout.id)
      }
    )
  }

  return (
    <div ref={rootRef} className="pointer-events-none absolute inset-0">
      {(layout.hudCutouts ?? []).map((cutout, i) => {
        const dest = getHudDestRect(cutout, sourceWidth, sourceHeight)
        const selected = cutout.id === selectedId
        return (
          <div
            key={cutout.id}
            data-hud-box
            data-arrow-keys
            onKeyUp={commitKey}
            onBlur={commitKey}
            role="group"
            tabIndex={0}
            aria-label={`Screen cutout ${i + 1} on the Short. Arrows move it. Shift and arrows resize it. Delete removes it.`}
            onFocus={() => onSelect(cutout.id)}
            onKeyDown={(e) => {
              if (e.key === 'Delete' || e.key === 'Backspace') {
                e.preventDefault()
                e.stopPropagation()
                onRemove(cutout.id)
                return
              }
              const step = boxStep(e)
              if (!step) return
              const next = clampHudPlacement(
                e.shiftKey
                  ? { ...cutout, width: cutout.width + step.dx + step.dy }
                  : { ...cutout, cx: cutout.cx + step.dx, cy: cutout.cy + step.dy },
                sourceWidth,
                sourceHeight
              )
              markKeyEdit()
              onLiveChange({ ...layout, hudCutouts: layout.hudCutouts?.map((c) => (c.id === cutout.id ? next : c)) })
            }}
            onPointerDown={(e) => beginDrag(e, cutout, 'move')}
            {...pointerHandlers}
            style={destRectStyle(dest, { '--frame': 'var(--hud)' } as React.CSSProperties)}
            className={cn(
              'crop-frame group pointer-events-auto absolute cursor-move',
              selected ? 'z-20' : 'z-10 [&:not(:hover)]:border-transparent [&:not(:hover)]:shadow-none'
            )}
          >
            <span
              className={cn(
                'pointer-events-none absolute left-1 top-1 rounded bg-[var(--hud)] px-1.5 py-0.5 text-[12px] font-semibold leading-none text-black',
                selected ? 'block' : 'hidden group-hover:block'
              )}
            >
              Place {i + 1}
            </span>
            <ResizeHandles
              handles={CORNER_HANDLES}
              colorVar="var(--hud)"
              size="sm"
              handleClassName={selected ? undefined : 'hidden group-hover:block'}
              onStart={(e, corner) => beginDrag(e, cutout, corner)}
              pointerHandlers={pointerHandlers}
            />
          </div>
        )
      })}
    </div>
  )
}
