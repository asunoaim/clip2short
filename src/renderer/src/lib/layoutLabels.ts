import type { LayoutMode, NormalizedRect } from '@shared/types'
import { OUTPUT_ASPECT } from '@shared/layout'

export const layoutNames: Record<LayoutMode, string> = {
  split: 'Split', pip: 'Floating cam', 'wide-blur': 'Wide blur', blur: 'Fit with blur', full: 'Fill frame'
}

export function fillDescription(aspect: number) {
  if (Math.abs(aspect - OUTPUT_ASPECT) < 0.001) return 'Whole frame'
  return aspect > OUTPUT_ASPECT ? 'Crops sides' : 'Crops height'
}

export function cropDescription(rect: NormalizedRect) {
  const horizontal = rect.w < 0.999
  const vertical = rect.h < 0.999
  if (!horizontal && !vertical) return 'The whole picture fits. Drag a corner to zoom in.'
  const edges = horizontal && vertical ? 'all four edges' : horizontal ? 'the sides' : 'the top and bottom'
  return 'Filling the frame crops ' + edges + '. Move the blue box to choose what stays.'
}
