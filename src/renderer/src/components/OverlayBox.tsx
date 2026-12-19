import { useRef, type CSSProperties, type PointerEvent, type RefObject } from 'react'
import type { NormalizedRect, PixelRect } from '@shared/types'
import { OUTPUT_HEIGHT, OUTPUT_WIDTH, type BoxHandle } from '@shared/layout'
import { cn } from '@renderer/lib/cn'

export function normRectStyle(rect: NormalizedRect, extra?: CSSProperties): CSSProperties {
  return {
    left: `${rect.x * 100}%`,
    top: `${rect.y * 100}%`,
    width: `${rect.w * 100}%`,
    height: `${rect.h * 100}%`,
    ...extra
  }
}

export function destRectStyle(dest: PixelRect, extra?: CSSProperties): CSSProperties {
  return {
    left: `${(dest.x / OUTPUT_WIDTH) * 100}%`,
    top: `${(dest.y / OUTPUT_HEIGHT) * 100}%`,
    width: `${(dest.w / OUTPUT_WIDTH) * 100}%`,
    height: `${(dest.h / OUTPUT_HEIGHT) * 100}%`,
    ...extra
  }
}

type DragMeta = {
  lastX: number
  lastY: number
  dx: number
  dy: number
  boxW: number
  boxH: number
  moved: boolean
}

/** Shared pointer-drag (2px deadzone, capture, commit-on-up) + held-arrow-key undo coalescing. */
export function useBoxInteraction<TDrag extends object, TState>({
  latest,
  containerRef,
  onMove,
  dragScale,
  onCommit,
  onEnd
}: {
  latest: TState
  containerRef: RefObject<HTMLDivElement | null>
  dragScale?: (drag: TDrag, event: PointerEvent) => number
  onMove: (drag: TDrag & DragMeta, dxPx: number, dyPx: number) => void
  onCommit: (state: TState) => void
  onEnd?: () => void
}) {
  const latestRef = useRef(latest)
  latestRef.current = latest
  const dragRef = useRef<(TDrag & DragMeta) | null>(null)
  const keyEditRef = useRef(false)

  const startDrag = (
    e: PointerEvent,
    payload: TDrag,
    afterCapture?: (el: HTMLElement) => void
  ): boolean => {
    e.preventDefault()
    e.stopPropagation()
    const bounds = containerRef.current?.getBoundingClientRect()
    if (!bounds) return false
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    afterCapture?.(el)
    dragRef.current = {
      ...payload,
      lastX: e.clientX,
      lastY: e.clientY,
      dx: 0,
      dy: 0,
      boxW: bounds.width,
      boxH: bounds.height,
      moved: false
    }
    return true
  }

  const onPointerMove = (e: PointerEvent): void => {
    e.stopPropagation()
    const drag = dragRef.current
    if (!drag) return
    const dxPx = e.clientX - drag.lastX
    const dyPx = e.clientY - drag.lastY
    if (!drag.moved && Math.hypot(dxPx, dyPx) < 2) return
    drag.moved = true
    // Scale only new movement so changing precision mid-drag cannot jump the box.
    const scale = dragScale?.(drag, e) ?? 1
    drag.dx += dxPx * scale
    drag.dy += dyPx * scale
    drag.lastX = e.clientX
    drag.lastY = e.clientY
    onMove(drag, drag.dx, drag.dy)
  }

  const onPointerUp = (e: PointerEvent): void => {
    e.stopPropagation()
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    onEnd?.()
    if (drag.moved) onCommit(latestRef.current)
  }

  const markKeyEdit = (): void => {
    keyEditRef.current = true
  }

  const commitKey = (): void => {
    if (!keyEditRef.current) return
    keyEditRef.current = false
    onCommit(latestRef.current)
  }

  return {
    latestRef,
    startDrag,
    markKeyEdit,
    commitKey,
    pointerHandlers: { onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onLostPointerCapture: onPointerUp }
  }
}

export const CORNER_HANDLES: readonly ('nw' | 'ne' | 'sw' | 'se')[] = ['nw', 'ne', 'sw', 'se']
export const ALL_HANDLES: readonly BoxHandle[] = ['n', 'e', 's', 'w', 'nw', 'ne', 'sw', 'se']

const HANDLE_POS_LG: Record<BoxHandle, string> = {
  n: 'inset-x-3 -top-1.5 h-3 cursor-ns-resize',
  s: 'inset-x-3 -bottom-1.5 h-3 cursor-ns-resize',
  w: 'inset-y-3 -left-1.5 w-3 cursor-ew-resize',
  e: 'inset-y-3 -right-1.5 w-3 cursor-ew-resize',
  nw: '-left-3 -top-3 cursor-nwse-resize',
  ne: '-right-3 -top-3 cursor-nesw-resize',
  sw: '-bottom-3 -left-3 cursor-nesw-resize',
  se: '-bottom-3 -right-3 cursor-nwse-resize'
}

const HANDLE_POS_SM: Record<'nw' | 'ne' | 'sw' | 'se', string> = {
  nw: '-left-2.5 -top-2.5 cursor-nwse-resize',
  ne: '-right-2.5 -top-2.5 cursor-nesw-resize',
  sw: '-bottom-2.5 -left-2.5 cursor-nesw-resize',
  se: '-bottom-2.5 -right-2.5 cursor-nwse-resize'
}

export function ResizeHandles<H extends BoxHandle>({
  handles,
  activeHandle,
  colorVar,
  size,
  handleClassName,
  onStart,
  pointerHandlers
}: {
  handles: readonly H[]
  activeHandle?: H
  colorVar: string
  size: 'sm' | 'lg'
  handleClassName?: string
  onStart: (e: PointerEvent, handle: H) => void
  pointerHandlers: {
    onPointerMove: (e: PointerEvent) => void
    onPointerUp: (e: PointerEvent) => void
    onPointerCancel: (e: PointerEvent) => void
  }
}) {
  return (
    <>
      {handles.map((handle) => {
        const isCorner = handle.length === 2
        const color = handle === activeHandle ? 'white' : colorVar
        return (
          <div
            key={handle}
            onPointerDown={(e) => onStart(e, handle)}
            {...pointerHandlers}
            className={cn(
              'absolute items-center justify-center',
              size === 'lg' ? cn('flex', isCorner && 'size-6', HANDLE_POS_LG[handle]) : cn('size-5', HANDLE_POS_SM[handle as 'nw' | 'ne' | 'sw' | 'se']),
              handleClassName
            )}
          >
            <span
              style={isCorner ? { borderColor: color } : { backgroundColor: color }}
              className={cn(
                'pointer-events-none rounded-[2px]',
                isCorner
                  ? cn(size === 'lg' ? 'size-3' : 'size-2.5', 'border-2 bg-[var(--surface-base)]')
                  : handle === 'n' || handle === 's'
                    ? 'h-1 w-4'
                    : 'h-4 w-1'
              )}
            />
          </div>
        )
      })}
    </>
  )
}
