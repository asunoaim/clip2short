import { describe, expect, it } from 'vitest'
import { positionCaptions } from '../caption-placement'
import { CAPTION_STYLES, getActiveWordOverhang, getCaptionTextBounds, getWordSpaceWidth, renderCaptions, wrapCaptionLines } from '../caption-renderer'
import { getDefaultCaptionStyle, sanitizeCaptionStyle } from '../captions'
import { getDefaultLayout, getPipDestRect, getSplitDimensions } from '../layout'
import { PLATFORM_GUIDES, SAFE_TEXT } from '../platform-guides'
import type { CaptionDocument, CaptionStyleId, LayoutMode } from '../types'

const style = getDefaultCaptionStyle('full')
const clear = positionCaptions(getDefaultLayout('blur'), style).positionY

describe('automatic caption placement', () => {
  it('clears the camera and the projected crosshair in Split', () => {
    const layout = getDefaultLayout('split')
    const { topHeight, bottomHeight } = getSplitDimensions(layout.splitRatio)
    const text = getCaptionTextBounds(positionCaptions(layout, style))
    expect(text.y).toBeGreaterThanOrEqual(topHeight)
    expect(text.y + text.h).toBeLessThanOrEqual(topHeight + bottomHeight / 2 - 60)
  })

  it('follows camera moves and restores the preferred height when clear', () => {
    const layout = { ...getDefaultLayout('pip'), pipX: 0.5, pipY: 0.74 }
    const moved = positionCaptions(layout, { ...style, styleId: 'comic', fontScale: 1.35 })
    const text = getCaptionTextBounds(moved)
    expect(text.y + text.h).toBeLessThanOrEqual(getPipDestRect(layout).y)
    expect(positionCaptions({ ...layout, pipY: 0.15 }, style).positionY).toBe(clear)
  })

  it('ignores a hidden Wide blur camera', () => {
    const layout = { ...getDefaultLayout('wide-blur'), wideBlurCamY: 0.65 }
    expect(positionCaptions(layout, style).positionY).toBeLessThan(0.5)
    expect(positionCaptions({ ...layout, wideBlurShowCam: false }, style).positionY).toBe(clear)
  })

  it('tracks a cropped recording center only while it is visible', () => {
    const gameplayRect = { x: 0.4, y: 0.14, w: 0.2, h: 0.5 }
    const layout = { ...getDefaultLayout('full'), gameplayRect }
    expect(positionCaptions(layout, style).positionY).toBeLessThan(clear)
    expect(positionCaptions({ ...layout, gameplayRect: { ...gameplayRect, x: 0 } }, style).positionY).toBe(clear)
  })

  it('keeps explicit choices through draft and preset reloads, even at the old default', () => {
    for (const preserveEnabled of [true, false]) {
      const manual = sanitizeCaptionStyle({ ...style, manualPosition: true }, 'full', { preserveEnabled })
      const split = getDefaultLayout('split')
      expect(positionCaptions(split, manual).positionY).toBe(0.72)
      const automatic = sanitizeCaptionStyle(positionCaptions(split, style), 'split', { preserveEnabled })
      expect(positionCaptions(getDefaultLayout('full'), automatic).positionY).toBe(clear)
    }
  })

  const modes: LayoutMode[] = ['split', 'pip', 'wide-blur', 'blur', 'full']
  const styles = Object.keys(CAPTION_STYLES) as CaptionStyleId[]

  it.each(modes)('stays clear of platform controls in %s at every size', (mode) => {
    for (const styleId of styles) {
      for (const fontScale of [0.75, 1, 1.2, 1.35]) {
        const text = getCaptionTextBounds(positionCaptions(getDefaultLayout(mode), { ...style, styleId, fontScale }))
        for (const { top, bottom } of Object.values(PLATFORM_GUIDES)) {
          expect(text.y).toBeGreaterThanOrEqual(1920 * top / 100)
          expect(text.y + text.h).toBeLessThanOrEqual(1920 * (1 - bottom / 100))
        }
      }
    }
  })

  it('wraps lines before the buttons on the right, with room for the highlighted word', () => {
    const railLeft = 1080 * (1 - PLATFORM_GUIDES.TikTok.right / 100)
    for (const styleId of styles) {
      const meta = CAPTION_STYLES[styleId]
      const { lines, fits } = wrapCaptionLines([330, 400, 90], meta, 78)
      expect(fits).toBe(true)
      expect(lines.map((line) => line.map((word) => word.idx))).toEqual([[0], [1, 2]])
      for (const line of lines) {
        const width = line.reduce((sum, word) => sum + word.width, 0) + (line.length - 1) * 26
        const grown = Math.max(...line.map((word) => getActiveWordOverhang(meta, 78, word.width)))
        expect(540 + width / 2 + grown).toBeLessThanOrEqual(railLeft)
      }
      expect(wrapCaptionLines([SAFE_TEXT.width], meta, 78).fits).toBe(false)
    }
  })

  it('leaves room for the outline and shadow of a word pushed aside', () => {
    for (const styleId of ['pop', 'pill', 'comic'] as const) {
      const meta = CAPTION_STYLES[styleId]
      const outline = Math.max(meta.stroke!.min, 78 * meta.stroke!.factor) / 2 + meta.shadow.ox
      const longest = SAFE_TEXT.width - 2 * (getActiveWordOverhang(meta, 78, 300) + outline)
      const lineCount = (line: number) =>
        wrapCaptionLines([300, line - 300 - getWordSpaceWidth(meta, 78)], meta, 78).lines.length
      // Comic and Pop also reserve a little for letters that lean past their measured width.
      expect(lineCount(longest - 24)).toBe(1)
      expect(lineCount(longest + 1)).toBe(2)
    }
  })

  it('shrinks one very long word until it stays clear of the buttons', () => {
    let widest = 0
    const target: Record<string, unknown> = { font: '' }
    target.measureText = (text: string) => ({ width: text.length * Number(/(\d+)px/.exec(String(target.font))![1]) })
    target.fillText = (_text: string, x: number) => { widest = Math.max(widest, -2 * x) }
    const ctx = new Proxy(target, { get: (t, key) => t[String(key)] ?? (() => {}) }) as unknown as CanvasRenderingContext2D
    const word = { id: 'w', text: 'W'.repeat(50), startSec: 0, endSec: 2, confidence: 1 }
    const doc = { language: 'en', words: [word] } as CaptionDocument
    for (const styleId of styles) {
      widest = 0
      expect(renderCaptions(ctx, 1, doc, { ...style, enabled: true, styleId })).toBe(true)
      expect(widest).toBeGreaterThan(0)
      expect(widest).toBeLessThanOrEqual(SAFE_TEXT.width)
    }
  })

  it('recognizes custom heights in older saves', () => {
    expect(sanitizeCaptionStyle({ positionY: 0.62 }, 'split').manualPosition).toBe(false)
    expect(sanitizeCaptionStyle({ positionY: 0.37 }, 'split').manualPosition).toBe(true)
    expect(sanitizeCaptionStyle({ positionY: NaN, manualPosition: true }, 'full').manualPosition).toBe(false)
  })
})
