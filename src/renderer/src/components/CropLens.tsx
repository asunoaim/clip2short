import { useEffectEvent, useLayoutEffect, useRef, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { BoxHandle } from '@shared/layout'
import type { NormalizedRect } from '@shared/types'
import { lensGeometry, MAGNIFICATION } from '../lib/cropLens'
import { subscribeVideoFrames } from '../lib/videoFrames'

const edges = {
  n: 'Top edge', e: 'Right edge', s: 'Bottom edge', w: 'Left edge',
  nw: 'Top left', ne: 'Top right', sw: 'Bottom left', se: 'Bottom right'
}

interface Props {
  source: RefObject<HTMLDivElement | null>
  video: HTMLVideoElement | null
  poster?: HTMLImageElement | null
  width: number
  height: number
  rect: NormalizedRect
  handle: BoxHandle
  along: number
  label: string
  color: string
}

export function CropLens({ source, video, poster, width, height, rect, handle, along, label, color }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  const pixelScale = useRef(1)

  // Keep the frame subscription and canvas allocation stable during a drag.
  const draw = useEffectEvent(() => {
    const lens = canvas.current
    const ctx = lens?.getContext('2d')
    if (!lens || !ctx) return
    const { box, x, y } = lensGeometry(rect, handle, width, height, along)
    const scale = pixelScale.current
    const frame = video && video.readyState >= 2 ? video : poster
    const w = lens.width
    const h = lens.height
    ctx.clearRect(0, 0, w, h)
    if (!frame) return
    const left = w / 2 - x * scale
    const top = h / 2 - y * scale
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(frame, left, top, width * scale, height * scale)
    ctx.beginPath()
    ctx.rect(0, 0, w, h)
    ctx.rect(left + box.x * scale, top + box.y * scale, box.w * scale, box.h * scale)
    ctx.fillStyle = 'rgba(0,0,0,0.58)'
    ctx.fill('evenodd')
  })

  useLayoutEffect(() => {
    const el = source.current
    const stage = el?.closest('.preview-stage')
    const view = panel.current
    const lens = canvas.current
    if (!el || !stage || !view || !lens) return

    const place = () => {
      const bounds = el.getBoundingClientRect()
      const area = stage.getBoundingClientRect()
      const available = Math.floor(area.bottom - bounds.bottom) - 16
      const below = available >= 92
      lens.style.height = (below ? Math.min(80, available - 36) : 80) + 'px'
      // Tall sources leave no room below. Use the inspector without shifting either video.
      view.style.left = (below ? bounds.left + (bounds.width - view.offsetWidth) / 2 : area.right + 24) + 'px'
      view.style.top = (below ? bounds.bottom + 10 : area.bottom - view.offsetHeight - 16) + 'px'
      const ratio = window.devicePixelRatio
      lens.width = Math.round(lens.clientWidth * ratio)
      lens.height = Math.round(lens.clientHeight * ratio)
      pixelScale.current = bounds.width / width * MAGNIFICATION * ratio
      draw()
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(el)
    observer.observe(stage)
    const stop = video && subscribeVideoFrames(video, draw)
    return () => {
      observer.disconnect()
      stop?.()
    }
  }, [source, video, width])

  useLayoutEffect(() => {
    draw()
  }, [rect, handle, along, poster, height])

  return createPortal(
    <div ref={panel} aria-hidden="true" className="pointer-events-none fixed z-40 w-60 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-raised)] p-1.5 shadow-lg">
      <div className="mb-1 flex items-center justify-between px-1 text-[12px] font-medium">
        <span>{label} · {edges[handle]}</span>
        <span className="ml-auto mr-3 text-[var(--text-muted)]">Alt · Fine</span>
        <span style={{ color }}>{MAGNIFICATION}×</span>
      </div>
      <div className="relative overflow-hidden rounded bg-[var(--surface-backdrop)]">
        <canvas ref={canvas} className="block h-20 w-full" />
        {/[we]/.test(handle) && (
          <div className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 border-y-[14px]" style={{ borderColor: color }} />
        )}
        {/[ns]/.test(handle) && (
          <div className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 border-x-[14px]" style={{ borderColor: color }} />
        )}
      </div>
    </div>,
    document.body
  )
}
