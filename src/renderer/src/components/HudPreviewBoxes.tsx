import { useRef } from 'react'
import type { HudCutout, LayoutConfig } from '@shared/types'
import { OUTPUT_HEIGHT, OUTPUT_WIDTH, clamp } from '@shared/layout'
import { HUD_MIN_WIDTH, clampHudPlacement, getHudDestRect } from '@shared/hud'
import { boxStep } from '../lib/editorKeys'
import { cn } from '@renderer/lib/cn'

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

type Drag = {
  id: string
  kind: 'move' | 'nw' | 'ne' | 'sw' | 'se'
  startX: number
  startY: number
  boxW: number
  boxH: number
  start: HudCutout
  moved: boolean
}

const SNAP = 0.02

/** Drag and resize handles for HUD cutouts on the 9:16 preview. */
export function HudPreviewBoxes({
  layout,
  sourceWidth,
  sourceHeight,
  selectedId,
  onSelect,
  onLiveChange,
  onCommitChange,
  onRemove
}: HudPreviewBoxesProps) {
  const keyEdit = useRef(false)
  const commitKey = () => {
    if (!keyEdit.current) return
    keyEdit.current = false
    onCommitChange(latestRef.current)
  }
  const rootRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<Drag | null>(null)
  const latestRef = useRef(layout)
  latestRef.current = layout

  const startDrag = (e: React.PointerEvent, cutout: HudCutout, kind: Drag['kind']): void => {
    e.preventDefault()
    e.stopPropagation()
    const bounds = rootRef.current?.getBoundingClientRect()
    if (!bounds) return
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    // Focus belongs to the box, so Delete works right after a click
    el.closest<HTMLElement>('[data-hud-box]')?.focus({ preventScroll: true })
    onSelect(cutout.id)
    dragRef.current = {
      id: cutout.id,
      kind,
      startX: e.clientX,
      startY: e.clientY,
      boxW: bounds.width,
      boxH: bounds.height,
      start: clampHudPlacement(cutout, sourceWidth, sourceHeight),
      moved: false
    }
  }

  const move = (e: React.PointerEvent): void => {
    e.stopPropagation()
    const drag = dragRef.current
    if (!drag) return
    const dxPx = e.clientX - drag.startX
    const dyPx = e.clientY - drag.startY
    if (!drag.moved && Math.hypot(dxPx, dyPx) < 2) return
    drag.moved = true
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
      const grow = west ? -dx : dx
      // The opposite corner stays put, so growth stops where that side meets the frame
      const roomW = west ? (dest.x + dest.w) / OUTPUT_WIDTH : 1 - dest.x / OUTPUT_WIDTH
      const roomH = north ? dest.y + dest.h : OUTPUT_HEIGHT - dest.y
      const width = clamp(
        drag.start.width + grow,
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
      hudCutouts: cur.hudCutouts?.map((c) =>
        c.id === drag.id ? { ...c, cx: next.cx, cy: next.cy, width: next.width } : c
      )
    })
  }

  const end = (e: React.PointerEvent): void => {
    e.stopPropagation()
    const drag = dragRef.current
    dragRef.current = null
    if (drag?.moved) onCommitChange(latestRef.current)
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
              const { dx, dy } = step
              const next = clampHudPlacement(e.shiftKey
                ? { ...cutout, width: cutout.width + dx + dy }
                : { ...cutout, cx: cutout.cx + dx, cy: cutout.cy + dy }, sourceWidth, sourceHeight)
              keyEdit.current = true
              onLiveChange({
                ...layout,
                hudCutouts: layout.hudCutouts?.map(c => c.id === cutout.id ? next : c)
              })
            }}
            onPointerDown={(e) => startDrag(e, cutout, 'move')}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            style={{
              left: `${(dest.x / OUTPUT_WIDTH) * 100}%`,
              top: `${(dest.y / OUTPUT_HEIGHT) * 100}%`,
              width: `${(dest.w / OUTPUT_WIDTH) * 100}%`,
              height: `${(dest.h / OUTPUT_HEIGHT) * 100}%`
            }}
            className={cn(
              'group pointer-events-auto absolute cursor-move border hover:border-[var(--hud)]',
              selected ? 'z-20 border-[var(--hud)]' : 'z-10 border-transparent'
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
            {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
              <div
                key={corner}
                onPointerDown={(e) => startDrag(e, cutout, corner)}
                onPointerMove={move}
                onPointerUp={end}
                onPointerCancel={end}
                className={cn(
                  'absolute size-5 items-center justify-center',
                  selected ? 'flex' : 'hidden group-hover:flex',
                  corner === 'nw' && '-left-2.5 -top-2.5 cursor-nwse-resize',
                  corner === 'ne' && '-right-2.5 -top-2.5 cursor-nesw-resize',
                  corner === 'sw' && '-bottom-2.5 -left-2.5 cursor-nesw-resize',
                  corner === 'se' && '-bottom-2.5 -right-2.5 cursor-nwse-resize'
                )}
              >
                <span className="pointer-events-none size-2.5 rounded-[2px] border-2 border-[var(--hud)] bg-[var(--surface-base)]" />
              </div>
            ))}
          </div>
        )
      })}
    </div>
  )
}
