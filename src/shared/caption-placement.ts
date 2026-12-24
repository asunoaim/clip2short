import { getCaptionTextBounds } from './caption-renderer'
import { getPipDestRect, getSplitDimensions, getWideBlurLayoutRects, OUTPUT_HEIGHT } from './layout'
import { SAFE_TEXT } from './platform-guides'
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

  // Stay clear of platform controls, then minimize overlap, then stay close to the preferred height.
  let positionY = 0.72
  let bestOverlap = Infinity
  for (let percent = 18; percent <= 84; percent++) {
    const candidate = percent / 100
    const text = getCaptionTextBounds({ ...style, positionY: candidate })
    if (text.y < SAFE_TEXT.top || text.y + text.h > SAFE_TEXT.bottom) continue
    let overlap = 0
    for (const rect of obstacles) {
      overlap += Math.max(0, Math.min(text.y + text.h, rect.y + rect.h) - Math.max(text.y, rect.y))
    }
    if (overlap < bestOverlap || (overlap === bestOverlap && Math.abs(candidate - 0.72) < Math.abs(positionY - 0.72))) {
      positionY = candidate
      bestOverlap = overlap
    }
  }
  return { ...style, positionY }
}
