import { useEffect, useRef, type RefObject } from 'react'
import { HOVER_COLUMNS, hoverSheet, hoverTile } from '@shared/hover-frames'
import { clamp } from '@shared/layout'
import { compactTime, trimTime } from '@shared/timeline'

interface HoverFrameProps {
  trackRef: RefObject<HTMLDivElement | null>
  proxyPath: string
  proxyUrl: string
  durationSec: number
  aspect: number
  view: { start: number; span: number }
}

const MAX_WIDTH = 168
const MAX_HEIGHT = 120
const REST_MS = 90
/** A seek that lands on the frame already shown presents nothing new, so draw it after this */
const SAME_FRAME_MS = 150
/** Zoomed in past this, one picture of the sheet covers so much track that it would look stuck */
const MAX_TILE_PX = 24

/** Shows the frame under the pointer. The main video keeps its place. */
export function HoverFrame({ trackRef, proxyPath, proxyUrl, durationSec, aspect, view }: HoverFrameProps) {
  const popupRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const timeRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef(view)
  viewRef.current = view
  const refreshRef = useRef<(() => void) | null>(null)

  const width = Math.round(Math.min(MAX_WIDTH, MAX_HEIGHT * aspect))
  const height = Math.round(width / aspect)

  // Zooming moves the time under a still pointer.
  useEffect(() => refreshRef.current?.(), [view])

  useEffect(() => {
    const track = trackRef.current
    const popup = popupRef.current
    const ctx = canvasRef.current?.getContext('2d')
    if (!track || !popup || !ctx || !proxyUrl) return

    const sheet = hoverSheet(durationSec)
    const jobId = crypto.randomUUID()
    const picture = new Image()
    let sheetReady = false
    let disposed = false
    let pointerX: number | null = null
    let raf = 0
    let restTimer = 0
    let sameFrameTimer = 0
    let video: HTMLVideoElement | null = null
    let seeking = false
    let wanted: number | null = null
    let shownTile = -1
    let hasPicture = false

    const reveal = () => {
      popup.dataset.shown = String(pointerX !== null && hasPicture)
    }

    const paint = (source: CanvasImageSource, x: number, y: number, w: number, h: number) => {
      ctx.drawImage(source, x, y, w, h, 0, 0, ctx.canvas.width, ctx.canvas.height)
      hasPicture = true
      reveal()
    }

    const seek = () => {
      if (!video || seeking || wanted === null || video.readyState < 1) return
      const target = clamp(wanted, 0, Math.max(0, video.duration - 0.001))
      wanted = null
      if (Math.abs(video.currentTime - target) < 0.001 && video.readyState >= 2) {
        drawExact()
        return
      }
      seeking = true
      window.clearTimeout(sameFrameTimer)
      video.currentTime = target
    }

    const drawExact = () => {
      // A late frame must not replace the picture for a pointer that has moved on.
      if (!video || pointerX === null || !exactAllowed) return
      paint(video, 0, 0, video.videoWidth, video.videoHeight)
      shownTile = -1
    }

    // `seeked` can fire while the video still holds the previous frame, so wait for the new one.
    const onPresented = () => {
      if (disposed || !video) return
      window.clearTimeout(sameFrameTimer)
      drawExact()
      video.requestVideoFrameCallback(onPresented)
    }

    let exactAllowed = false
    const showExact = (sec: number) => {
      exactAllowed = true
      wanted = sec
      if (!video) {
        video = document.createElement('video')
        video.muted = true
        video.preload = 'auto'
        video.addEventListener('loadeddata', seek)
        video.addEventListener('seeked', () => {
          seeking = false
          window.clearTimeout(sameFrameTimer)
          sameFrameTimer = window.setTimeout(drawExact, SAME_FRAME_MS)
          seek()
        })
        video.requestVideoFrameCallback(onPresented)
        video.src = proxyUrl
      }
      seek()
    }

    const update = () => {
      raf = 0
      if (pointerX === null) return
      const { start, span } = viewRef.current
      const rect = track.getBoundingClientRect()
      const x = clamp(pointerX - rect.left, 0, rect.width)
      const sec = start + (x / Math.max(1, rect.width)) * span
      const half = popup.offsetWidth / 2
      popup.style.transform = `translateX(${clamp(x, half, Math.max(half, rect.width - half)) - half}px)`
      if (timeRef.current) timeRef.current.textContent = rect.width / span >= 100 ? trimTime(sec) : compactTime(sec)

      window.clearTimeout(restTimer)
      const useTiles = sheetReady && rect.width / (span * sheet.rate) <= MAX_TILE_PX
      if (sheetReady && (useTiles || !hasPicture)) {
        const tile = hoverTile(sheet, sec)
        if (tile !== shownTile) {
          const tileW = picture.naturalWidth / HOVER_COLUMNS
          const tileH = picture.naturalHeight / sheet.rows
          paint(picture, (tile % HOVER_COLUMNS) * tileW, Math.floor(tile / HOVER_COLUMNS) * tileH, tileW, tileH)
          shownTile = tile
        }
      }
      if (useTiles) {
        exactAllowed = false
        restTimer = window.setTimeout(() => showExact(sec), REST_MS)
      } else {
        showExact(sec)
      }
    }

    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update)
    }

    const hide = () => {
      pointerX = null
      // The next hover starts elsewhere, so it must not open on this picture.
      hasPicture = false
      shownTile = -1
      exactAllowed = false
      wanted = null
      window.clearTimeout(restTimer)
      reveal()
    }

    const move = (event: PointerEvent) => {
      // While dragging, the main video already shows this frame.
      if (event.pointerType === 'touch' || event.buttons) {
        if (pointerX !== null) hide()
        return
      }
      pointerX = event.clientX
      schedule()
    }

    refreshRef.current = () => {
      if (pointerX !== null) schedule()
    }
    track.addEventListener('pointermove', move)
    track.addEventListener('pointerdown', hide)
    track.addEventListener('pointerleave', hide)
    track.addEventListener('pointercancel', hide)

    window.clip2short
      .getHoverFrames(proxyPath, durationSec, jobId)
      .then(async (url) => {
        if (!url || disposed) return
        picture.src = url
        await picture.decode()
        if (disposed) return
        sheetReady = true
        refreshRef.current?.()
      })
      // Without the sheet, hovering still reads exact frames from the preview.
      .catch(() => {})

    return () => {
      disposed = true
      window.clearTimeout(sameFrameTimer)
      refreshRef.current = null
      cancelAnimationFrame(raf)
      window.clearTimeout(restTimer)
      track.removeEventListener('pointermove', move)
      track.removeEventListener('pointerdown', hide)
      track.removeEventListener('pointerleave', hide)
      track.removeEventListener('pointercancel', hide)
      popup.dataset.shown = 'false'
      if (!sheetReady) window.clip2short.cancelHoverFrames(jobId).catch(() => {})
      if (video) {
        video.removeAttribute('src')
        video.load()
      }
    }
  }, [trackRef, proxyPath, proxyUrl, durationSec])

  return (
    <div ref={popupRef} aria-hidden="true" data-shown="false" className="hover-frame">
      <canvas ref={canvasRef} width={width * 2} height={height * 2} style={{ width, height }} className="block rounded" />
      <div ref={timeRef} className="pt-0.5 text-center font-mono text-[12px] tabular-nums text-[var(--text-primary)]" />
    </div>
  )
}
