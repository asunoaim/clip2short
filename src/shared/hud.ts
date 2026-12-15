import type { HudCutout, NormalizedRect, PixelRect } from './types'
import { OUTPUT_HEIGHT, OUTPUT_WIDTH, clamp, isNum, isObj, overlapArea, placeInFrame, rectToEvenPixels, toEven } from './layout'

export const MAX_HUD_CUTOUTS = 3
const HUD_MIN_SOURCE = 0.03
export const HUD_MIN_WIDTH = 0.12

const START_W = 0.26
const START_H = 0.24
const START_SPOTS: [number, number][] = [
  [0.72, 0.06], [0.02, 0.06], [0.72, 0.7], [0.02, 0.7],
  [0.72, 0.38], [0.02, 0.38], [0.37, 0.06], [0.37, 0.7]
]

/** A new cutout whose source box starts clear of `avoid` (the facecam and other cutouts). */
export function createHudCutout(id: string, index = 0, avoid: NormalizedRect[] = []): HudCutout {
  const best = START_SPOTS.map(([x, y]) => {
    const rect = { x, y, w: START_W, h: START_H }
    return { rect, overlap: avoid.reduce((sum, a) => sum + overlapArea(a, rect), 0) }
  }).reduce((a, b) => (b.overlap < a.overlap - 1e-9 ? b : a))
  return { id, source: best.rect, cx: 0.5, cy: clamp(0.42 + index * 0.2, 0, 1), width: 0.6 }
}

export function getHudSourceRect(cutout: HudCutout, sourceW: number, sourceH: number): PixelRect {
  return rectToEvenPixels(cutout.source, sourceW, sourceH)
}

export function getHudDestRect(cutout: HudCutout, sourceW: number, sourceH: number): PixelRect {
  const src = getHudSourceRect(cutout, sourceW, sourceH)
  const ratio = src.h / src.w
  let w = OUTPUT_WIDTH * clamp(cutout.width, HUD_MIN_WIDTH, 1)
  if (w * ratio > OUTPUT_HEIGHT) w = OUTPUT_HEIGHT / ratio
  const outW = Math.min(OUTPUT_WIDTH, toEven(w, 16))
  const outH = Math.min(OUTPUT_HEIGHT, toEven(outW * ratio, 16))
  return {
    ...placeInFrame(outW, outH, cutout.cx * OUTPUT_WIDTH - outW / 2, cutout.cy * OUTPUT_HEIGHT - outH / 2),
    w: outW,
    h: outH
  }
}

export function clampHudPlacement(cutout: HudCutout, sourceW: number, sourceH: number): HudCutout {
  const dest = getHudDestRect(cutout, sourceW, sourceH)
  return {
    ...cutout,
    cx: (dest.x + dest.w / 2) / OUTPUT_WIDTH,
    cy: (dest.y + dest.h / 2) / OUTPUT_HEIGHT,
    width: dest.w / OUTPUT_WIDTH
  }
}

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
  const list: HudCutout[] = []
  for (const item of raw) {
    if (!isObj(item)) continue
    const { id, source, cx, cy, width } = item
    if (typeof id !== 'string' || !id || list.some((c) => c.id === id)) continue
    if (!isNum(cx) || !isNum(cy) || !isNum(width) || !isObj(source)) continue
    const { x, y, w, h } = source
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
