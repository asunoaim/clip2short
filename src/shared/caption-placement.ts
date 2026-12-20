import { getExportCaptionBand } from './caption-renderer'
import { getPipDestRect, getSplitDimensions, getWideBlurLayoutRects, OUTPUT_HEIGHT } from './layout'
import type { CaptionStyleConfig, LayoutConfig, PixelRect } from './types'

/** Project the recording center (the usual crosshair) through the gameplay crop. */
export function positionCaptions(layout: LayoutConfig, style: CaptionStyleConfig): CaptionStyleConfig {
  if (style.manualPosition) return style

  let gameplay: Pick<PixelRect, 'y' | 'h'> = { y: 0, h: OUTPUT_HEIGHT }
  let cam: Pick<PixelRect, 'y' | 'h'> | null = null
  if (layout.mode === 'split') {
    const { topHeight, bottomHeight } = getSplitDimensions(layout.splitRatio)
    cam = { y: 0, h: topHeight }
    gameplay = { y: topHeight, h: bottomHeight }
  } else if (layout.mode === 'pip') {
    cam = getPipDestRect(layout)
  } else if (layout.mode === 'wide-blur') {
    const rects = getWideBlurLayoutRects(layout)
    gameplay = rects.gameplay
    cam = rects.cam
  }

  const obstacles = cam ? [cam] : []
  const crop = layout.mode === 'blur' ? { x: 0, y: 0, w: 1, h: 1 } : layout.gameplayRect
  if (crop.x <= 0.5 && crop.x + crop.w >= 0.5 && crop.y <= 0.5 && crop.y + crop.h >= 0.5) {
    const center = gameplay.y + gameplay.h * (0.5 - crop.y) / crop.h
    obstacles.push({ y: center - 60, h: 120 })
  }

  // Minimize overlap, breaking ties by distance from the preferred height.
  let positionY = 0.72
  let bestOverlap = Infinity
  for (let percent = 18; percent <= 84; percent++) {
    const candidate = percent / 100
    const band = getExportCaptionBand({ ...style, positionY: candidate })
    let overlap = 0
    for (const rect of obstacles) {
      overlap += Math.max(0, Math.min(band.y + band.h, rect.y + rect.h) - Math.max(band.y, rect.y))
    }
    if (overlap < bestOverlap || (overlap === bestOverlap && Math.abs(candidate - 0.72) < Math.abs(positionY - 0.72))) {
      positionY = candidate
      bestOverlap = overlap
    }
  }
  return { ...style, positionY }
}
