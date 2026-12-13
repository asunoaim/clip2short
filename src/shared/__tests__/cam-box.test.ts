import { describe, expect, it } from 'vitest'
import {
  OUTPUT_HEIGHT,
  OUTPUT_WIDTH,
  getCamAspectLimits,
  getDefaultLayout,
  getPipDestRect,
  getSplitDimensions,
  getWideBlurLayoutRects,
  normalizeLayoutForSource,
  rectToEvenPixels,
  resizeCamRect
} from '../layout'
import { sanitizeStoredLayout } from '../framing-memory'
import type { LayoutConfig, LayoutMode, NormalizedRect } from '../types'

const W = 1920
const H = 1080
const SRC = W / H
/** A 4:3-ish handcam overlay at the right edge */
const CAM: NormalizedRect = { x: 0.82, y: 0.18, w: 0.18, h: 0.236 }

function framed(mode: LayoutMode, camBox: NormalizedRect, extra: Partial<LayoutConfig> = {}): LayoutConfig {
  return normalizeLayoutForSource(
    { ...getDefaultLayout(mode, W, H), ...extra, facecamRect: camBox, camBox },
    W,
    H
  )
}

function slotOf(layout: LayoutConfig): { w: number; h: number } {
  if (layout.mode === 'split') return { w: OUTPUT_WIDTH, h: getSplitDimensions(layout.splitRatio).topHeight }
  if (layout.mode === 'pip') return getPipDestRect(layout)
  return getWideBlurLayoutRects(layout).cam!
}

describe('cam box', () => {
  it('shows the whole cam unstretched in every cam layout', () => {
    for (const mode of ['split', 'pip', 'wide-blur'] as const) {
      const layout = framed(mode, CAM)
      expect(layout.facecamRect).toEqual(CAM)
      const src = rectToEvenPixels(layout.facecamRect, W, H)
      const slot = slotOf(layout)
      expect(Math.abs(slot.w / slot.h / (src.w / src.h) - 1)).toBeLessThan(0.02)
    }
  })

  it('survives layout switches, including one that cannot show its shape', () => {
    const tall: NormalizedRect = { x: 0.1, y: 0.2, w: 0.1, h: 0.4 }
    const pip = framed('pip', tall)
    const split = normalizeLayoutForSource({ ...pip, mode: 'split' }, W, H)
    expect(split.facecamRect.h).toBeLessThan(tall.h)
    expect(split.facecamRect.y).toBeGreaterThan(tall.y)
    const back = normalizeLayoutForSource({ ...split, mode: 'pip' }, W, H)
    expect(back.facecamRect).toEqual(tall)
  })

  it('keeps gameplay filling the rest of Split without stretching', () => {
    const layout = framed('split', CAM)
    const { bottomHeight } = getSplitDimensions(layout.splitRatio)
    const g = layout.gameplayRect
    expect((g.w * SRC) / g.h).toBeCloseTo(OUTPUT_WIDTH / bottomHeight, 2)
    expect(normalizeLayoutForSource(layout, W, H)).toEqual(layout)
  })

  it('gives the gameplay box back after the cam was resized and restored', () => {
    for (const [w, h] of [[1920, 1080], [1440, 1080], [1080, 1920]]) {
      const start = normalizeLayoutForSource(
        { ...getDefaultLayout('split', w, h), gameplayRect: { x: 0, y: 0, w: 0.4, h: 1 } }, w, h
      )
      const cam = start.facecamRect
      const tall = { ...cam, y: 0, h: Math.min(1, cam.h * 1.7) }
      const resized = normalizeLayoutForSource({ ...start, facecamRect: tall, camBox: tall }, w, h)
      const back = normalizeLayoutForSource({ ...resized, facecamRect: cam, camBox: cam }, w, h)
      expect(back.gameplayRect).toEqual(start.gameplayRect)
    }
  })

  it('repairs the 9:16 cam box older versions stored in Full', () => {
    const { camAspect: _new, ...old } = getDefaultLayout('full', W, H)
    const stored = sanitizeStoredLayout({ ...old, facecamRect: { x: 0.1, y: 0.6, w: 0.0886, h: 0.28 } })!
    const split = normalizeLayoutForSource({ ...stored, mode: 'split' }, W, H)
    expect(getSplitDimensions(split.splitRatio).topHeight).toBeLessThan(660)
  })

  it('never stretches small cam boxes', () => {
    for (let i = 0; i < 60; i++) {
      const box = { x: 0.1, y: 0.1, w: 0.05 + i * 0.0013, h: 0.07 + i * 0.0007 }
      const layout = normalizeLayoutForSource({ ...getDefaultLayout('pip', 854, 480), facecamRect: box, camBox: box }, 854, 480)
      const src = rectToEvenPixels(layout.facecamRect, 854, 480)
      const slot = getPipDestRect(layout)
      expect(Math.abs(slot.w / slot.h / (src.w / src.h) - 1)).toBeLessThan(0.01)
    }
  })

  it('lets a side handle change one dimension only and stops at the shape limit', () => {
    const wider = resizeCamRect(CAM, 'w', -0.02, 0.3, SRC, 'pip')
    expect(wider.h).toBe(CAM.h)
    expect(wider.y).toBe(CAM.y)
    expect(wider.x + wider.w).toBeCloseTo(CAM.x + CAM.w, 9)
    const flat = resizeCamRect(CAM, 's', 0, -0.2, SRC, 'split')
    expect(flat.w).toBe(CAM.w)
    expect((flat.w * SRC) / flat.h).toBeCloseTo(getCamAspectLimits('split').max, 4)
  })

  it('never leaves the frame or the allowed shapes, whatever the drag', () => {
    const handles = ['n', 'e', 's', 'w', 'nw', 'ne', 'sw', 'se'] as const
    for (const mode of ['split', 'pip', 'wide-blur'] as const) {
      const { min, max } = getCamAspectLimits(mode)
      for (const handle of handles) {
        for (const dx of [-2, -0.1, 0, 0.1, 2]) {
          for (const dy of [-2, -0.1, 0, 0.1, 2]) {
            const r = resizeCamRect({ x: 0.3, y: 0.3, w: 0.25, h: 0.25 }, handle, dx, dy, SRC, mode)
            expect(Math.min(r.x, r.y)).toBeGreaterThanOrEqual(-1e-9)
            expect(Math.max(r.x + r.w, r.y + r.h)).toBeLessThanOrEqual(1 + 1e-9)
            const aspect = (r.w * SRC) / r.h
            expect(aspect).toBeGreaterThan(min - 1e-6)
            expect(aspect).toBeLessThan(max + 1e-6)
          }
        }
      }
    }
  })

  it('keeps floating cams inside the Short wherever they are dragged', () => {
    for (const mode of ['pip', 'wide-blur'] as const) {
      const layout = framed(mode, CAM, {
        pipX: 1, pipY: 1, pipScale: 1, wideBlurCamX: 1, wideBlurCamY: 1, wideBlurCamScale: 1
      })
      const d = mode === 'pip' ? getPipDestRect(layout) : getWideBlurLayoutRects(layout).cam!
      expect(d.x + d.w).toBeLessThanOrEqual(OUTPUT_WIDTH)
      expect(d.y + d.h).toBeLessThanOrEqual(OUTPUT_HEIGHT)
    }
  })

  it('opens layouts saved with the old sliders at the same slot sizes', () => {
    const { camAspect: _new, ...old } = getDefaultLayout('wide-blur', W, H)
    const restored = sanitizeStoredLayout(JSON.parse(JSON.stringify({ ...old, wideBlurCamX: undefined })))!
    const now = normalizeLayoutForSource(restored, W, H)
    const cam = getWideBlurLayoutRects(now).cam!
    expect(cam.w).toBe(810)
    expect(Math.abs(cam.h - 460)).toBeLessThanOrEqual(2)
    const split = normalizeLayoutForSource(sanitizeStoredLayout(getDefaultLayout('split', W, H))!, W, H)
    expect(getSplitDimensions(split.splitRatio).topHeight).toBe(640)
  })

  it('remembers the cam box and dragged position', () => {
    const layout = framed('pip', CAM, { pipX: 0.4, pipY: 0.7 })
    const restored = sanitizeStoredLayout(JSON.parse(JSON.stringify(layout)))!
    expect(restored.camBox).toEqual(CAM)
    expect([restored.pipX, restored.pipY]).toEqual([0.4, 0.7])
  })
})
