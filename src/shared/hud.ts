import type { HudCutout, NormalizedRect, PixelRect } from './types'
import { OUTPUT_HEIGHT, OUTPUT_WIDTH, clamp, rectToEvenPixels, toEven } from './layout'

/** HUD cutouts: copies of part of the source (killfeed, minimap) placed anywhere on the Short. */

export const MAX_HUD_CUTOUTS = 3
export const HUD_MIN_SOURCE = 0.03
export const HUD_MIN_WIDTH = 0.12

const START_W = 0.26
const START_H = 0.24
/** Upper right first (most killfeeds), then upper left (most minimaps), then the rest */
const START_SPOTS: [number, number][] = [
  [0.72, 0.06],
  [0.02, 0.06],
  [0.72, 0.7],
  [0.02, 0.7],
  [0.72, 0.38],
  [0.02, 0.38],
  [0.37, 0.06],
  [0.37, 0.7]
]

function overlapArea(a: NormalizedRect, b: NormalizedRect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

/** A new cutout whose source box starts clear of `avoid` (the facecam and other cutouts). */
export function createHudCutout(id: string, index = 0, avoid: NormalizedRect[] = []): HudCutout {
  const spots = START_SPOTS.map(([x, y]) => {
    const rect = { x, y, w: START_W, h: START_H }
    return { rect, overlap: avoid.reduce((sum, a) => sum + overlapArea(a, rect), 0) }
  })
  const best = spots.reduce((a, b) => (b.overlap < a.overlap - 1e-9 ? b : a))
  return {
    id,
    source: best.rect,
    cx: 0.5,
    cy: clamp(0.42 + index * 0.2, 0, 1),
    width: 0.6
  }
}

/** Source pixels of a cutout. Shared by preview and export. */
export function getHudSourceRect(cutout: HudCutout, sourceW: number, sourceH: number): PixelRect {
  return rectToEvenPixels(cutout.source, sourceW, sourceH)
}

/**
 * Where a cutout lands on the 1080x1920 Short: same shape as its source (never stretched) and
 * always fully inside the frame. Shared by preview and export.
 */
export function getHudDestRect(cutout: HudCutout, sourceW: number, sourceH: number): PixelRect {
  const src = getHudSourceRect(cutout, sourceW, sourceH)
  const ratio = src.h / src.w
  let w = OUTPUT_WIDTH * clamp(cutout.width, HUD_MIN_WIDTH, 1)
  if (w * ratio > OUTPUT_HEIGHT) w = OUTPUT_HEIGHT / ratio
  const outW = Math.min(OUTPUT_WIDTH, toEven(w, 16))
  const outH = Math.min(OUTPUT_HEIGHT, toEven(outW * ratio, 16))
  return {
    x: toEven(clamp(cutout.cx * OUTPUT_WIDTH - outW / 2, 0, OUTPUT_WIDTH - outW), 0),
    y: toEven(clamp(cutout.cy * OUTPUT_HEIGHT - outH / 2, 0, OUTPUT_HEIGHT - outH), 0),
    w: outW,
    h: outH
  }
}

/** Moves the stored center to where the cutout is really drawn, so dragging back responds at once. */
export function clampHudPlacement(cutout: HudCutout, sourceW: number, sourceH: number): HudCutout {
  const dest = getHudDestRect(cutout, sourceW, sourceH)
  return {
    ...cutout,
    cx: (dest.x + dest.w / 2) / OUTPUT_WIDTH,
    cy: (dest.y + dest.h / 2) / OUTPUT_HEIGHT,
    width: dest.w / OUTPUT_WIDTH
  }
}

/** Free-aspect corner resize of a source box; the opposite corner stays put. */
export function resizeFreeRect(
  start: NormalizedRect,
  corner: 'nw' | 'ne' | 'sw' | 'se',
  dx: number,
  dy: number,
  min = HUD_MIN_SOURCE
): NormalizedRect {
  const right = start.x + start.w
  const bottom = start.y + start.h
  const west = corner === 'nw' || corner === 'sw'
  const north = corner === 'nw' || corner === 'ne'
  const x0 = west ? clamp(start.x + dx, 0, right - min) : start.x
  const x1 = west ? right : clamp(right + dx, start.x + min, 1)
  const y0 = north ? clamp(start.y + dy, 0, bottom - min) : start.y
  const y1 = north ? bottom : clamp(bottom + dy, start.y + min, 1)
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

export function sanitizeHudCutouts(raw: unknown): HudCutout[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
  const list: HudCutout[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const { id, source, cx, cy, width } = item as Record<string, unknown>
    if (typeof id !== 'string' || !id || list.some((c) => c.id === id)) continue
    if (!isNum(cx) || !isNum(cy) || !isNum(width) || !source || typeof source !== 'object') continue
    const { x, y, w, h } = source as Record<string, unknown>
    if (!isNum(x) || !isNum(y) || !isNum(w) || !isNum(h)) continue
    if (w < HUD_MIN_SOURCE / 2 || h < HUD_MIN_SOURCE / 2 || w > 1 || h > 1) continue
    list.push({
      id,
      source: { x: clamp(x, 0, 1 - w), y: clamp(y, 0, 1 - h), w, h },
      cx: clamp(cx, 0, 1),
      cy: clamp(cy, 0, 1),
      width: clamp(width, HUD_MIN_WIDTH, 1)
    })
  }
  return list.length > 0 ? list.slice(0, MAX_HUD_CUTOUTS) : undefined
}
