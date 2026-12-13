import { describe, expect, it } from 'vitest'
import { buildVideoFilter } from '../ffmpeg-args'
import { parseFramingStore, recallFraming, rememberFraming, sanitizeStoredLayout } from '../framing-memory'
import {
  clampHudPlacement,
  createHudCutout,
  getHudDestRect,
  getHudSourceRect,
  resizeFreeRect,
  sanitizeHudCutouts
} from '../hud'
import { getDefaultLayout } from '../layout'
import type { ClipMetadata, LayoutMode } from '../types'

const clip: ClipMetadata = {
  filePath: 'a.mkv',
  fileName: 'a.mkv',
  width: 1920,
  height: 1080,
  fps: 60,
  durationSec: 10,
  videoCodec: 'h264',
  isHdr: false,
  audioTracks: []
}

describe('HUD cutout geometry', () => {
  it('keeps the source shape and stays inside the Short', () => {
    for (const source of [
      { x: 0.7, y: 0, w: 0.3, h: 0.05 },
      { x: 0, y: 0, w: 0.04, h: 1 },
      { x: 0, y: 0, w: 1, h: 1 }
    ]) {
      for (const [cx, cy, width] of [[0, 0, 1], [1, 1, 0.5], [0.5, 0.5, 0.12]]) {
        const c = { id: 'a', source, cx, cy, width }
        const src = getHudSourceRect(c, 1920, 1080)
        const d = getHudDestRect(c, 1920, 1080)
        expect(d.x >= 0 && d.y >= 0 && d.x + d.w <= 1080 && d.y + d.h <= 1920).toBe(true)
        for (const v of [d.x, d.y, d.w, d.h]) expect(v % 2).toBe(0)
        expect(Math.abs(d.h - (d.w * src.h) / src.w)).toBeLessThanOrEqual(2 + 16 * (d.h <= 16 ? 1 : 0))
      }
    }
  })

  it('stores the clamped center so dragging back responds at once', () => {
    const c = clampHudPlacement({ ...createHudCutout('a'), cx: 5, cy: -3 }, 1920, 1080)
    const d = getHudDestRect(c, 1920, 1080)
    expect(d.x + d.w).toBe(1080)
    expect(d.y).toBe(0)
    expect(c.cx).toBeLessThan(1)
  })

  it('resizes freely from each corner within the frame', () => {
    const start = { x: 0.4, y: 0.4, w: 0.2, h: 0.2 }
    expect(resizeFreeRect(start, 'se', 0.1, 0.05).w).toBeCloseTo(0.3)
    const nw = resizeFreeRect(start, 'nw', -2, 2)
    expect(nw.x).toBe(0)
    expect(nw.x + nw.w).toBeCloseTo(0.6)
    expect(nw.h).toBeCloseTo(0.03)
  })

  it('starts clear of the facecam and of other cutouts', () => {
    const avoid = [{ x: 0.78, y: 0.05, w: 0.2, h: 0.2 }]
    for (let i = 0; i < 3; i++) {
      const { source } = createHudCutout(`c${i}`, i, avoid)
      for (const a of avoid) {
        const apart =
          source.x >= a.x + a.w || a.x >= source.x + source.w || source.y >= a.y + a.h || a.y >= source.y + source.h
        expect(apart).toBe(true)
      }
      avoid.push(source)
    }
  })

  it('rejects damaged stored cutouts and keeps at most three', () => {
    expect(sanitizeHudCutouts('x')).toBeUndefined()
    expect(sanitizeHudCutouts([{ id: 'a' }, null, { ...createHudCutout('b'), cx: NaN }])).toBeUndefined()
    const many = Array.from({ length: 5 }, (_, i) => createHudCutout(`c${i}`, i))
    expect(sanitizeHudCutouts(many)).toEqual(many.slice(0, 3))
  })

  it('is kept in sessions and presets but not in per-resolution memory', () => {
    const layout = { ...getDefaultLayout('split'), hudCutouts: [createHudCutout('a')] }
    expect(sanitizeStoredLayout(JSON.parse(JSON.stringify(layout)))).toEqual(layout)
    const store = parseFramingStore(JSON.stringify(rememberFraming({}, '1920x1080', layout)))
    expect(recallFraming(store, '1920x1080')?.hudCutouts).toBeUndefined()
  })
})

describe('HUD cutout export filter', () => {
  const modes: LayoutMode[] = ['split', 'pip', 'wide-blur', 'blur', 'full']

  it('is unchanged without cutouts', () => {
    for (const mode of modes) {
      const filter = buildVideoFilter(clip, getDefaultLayout(mode), 60)
      expect(filter.startsWith('[0:v]fps=60,')).toBe(true)
      expect(filter).not.toContain('hud')
    }
  })

  it('connects every label exactly once in all layouts', () => {
    for (const mode of modes) {
      for (const n of [1, 3]) {
        const layout = {
          ...getDefaultLayout(mode),
          hudCutouts: Array.from({ length: n }, (_, i) => createHudCutout(`c${i}`, i))
        }
        const filter = buildVideoFilter(clip, layout, 60)
        const counts = new Map<string, number>()
        for (const m of filter.matchAll(/\[([a-z0-9:]+)\]/g)) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1)
        expect(counts.get('vout')).toBe(1)
        expect(counts.get('0:v')).toBe(1)
        for (const [label, count] of counts) {
          if (label !== 'vout' && label !== '0:v') expect([mode, label, count]).toEqual([mode, label, 2])
        }
        expect(filter.match(/split=/g)!.length).toBeGreaterThanOrEqual(1)
      }
    }
  })
})
