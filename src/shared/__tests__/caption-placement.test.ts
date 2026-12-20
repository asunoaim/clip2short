import { describe, expect, it } from 'vitest'
import { positionCaptions } from '../caption-placement'
import { getExportCaptionBand } from '../caption-renderer'
import { getDefaultCaptionStyle, sanitizeCaptionStyle } from '../captions'
import { getDefaultLayout, getPipDestRect, getSplitDimensions, OUTPUT_HEIGHT } from '../layout'

const style = getDefaultCaptionStyle('full')

describe('automatic caption placement', () => {
  it('clears the camera and the projected crosshair in Split', () => {
    const layout = getDefaultLayout('split')
    const { topHeight, bottomHeight } = getSplitDimensions(layout.splitRatio)
    const band = getExportCaptionBand(positionCaptions(layout, style))
    expect(band.y).toBeGreaterThan(topHeight + bottomHeight / 2)
    expect(band.y + band.h).toBeLessThan(OUTPUT_HEIGHT)
  })

  it('follows camera moves and restores the preferred height when clear', () => {
    const layout = { ...getDefaultLayout('pip'), pipX: 0.5, pipY: 0.74 }
    const moved = positionCaptions(layout, { ...style, styleId: 'comic', fontScale: 1.35 })
    const band = getExportCaptionBand(moved)
    expect(band.y + band.h).toBeLessThanOrEqual(getPipDestRect(layout).y)
    expect(band.y + band.h).toBeLessThan(OUTPUT_HEIGHT / 2)
    expect(positionCaptions({ ...layout, pipY: 0.15 }, moved).positionY).toBe(0.72)
  })

  it('ignores a hidden Wide blur camera', () => {
    const layout = { ...getDefaultLayout('wide-blur'), wideBlurCamY: 0.65 }
    expect(positionCaptions(layout, style).positionY).toBeLessThan(0.5)
    expect(positionCaptions({ ...layout, wideBlurShowCam: false }, style).positionY).toBe(0.72)
  })

  it('tracks a cropped recording center only while it is visible', () => {
    const gameplayRect = { x: 0.4, y: 0.14, w: 0.2, h: 0.5 }
    const layout = { ...getDefaultLayout('full'), gameplayRect }
    expect(positionCaptions(layout, style).positionY).toBeLessThan(0.72)
    expect(positionCaptions({ ...layout, gameplayRect: { ...gameplayRect, x: 0 } }, style).positionY).toBe(0.72)
  })

  it('keeps explicit choices through draft and preset reloads, even at the old default', () => {
    for (const preserveEnabled of [true, false]) {
      const manual = sanitizeCaptionStyle({ ...style, manualPosition: true }, 'full', { preserveEnabled })
      const split = getDefaultLayout('split')
      expect(positionCaptions(split, manual).positionY).toBe(0.72)
      const automatic = sanitizeCaptionStyle(positionCaptions(split, style), 'split', { preserveEnabled })
      expect(positionCaptions(getDefaultLayout('full'), automatic).positionY).toBe(0.72)
    }
  })

  it('recognizes custom heights in older saves', () => {
    expect(sanitizeCaptionStyle({ positionY: 0.62 }, 'split').manualPosition).toBe(false)
    expect(sanitizeCaptionStyle({ positionY: 0.37 }, 'split').manualPosition).toBe(true)
    expect(sanitizeCaptionStyle({ positionY: NaN, manualPosition: true }, 'full').manualPosition).toBe(false)
  })
})
