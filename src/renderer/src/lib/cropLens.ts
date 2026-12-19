import { rectToEvenPixels, type BoxHandle } from '@shared/layout'
import type { NormalizedRect } from '@shared/types'

export const MAGNIFICATION = 8

// Match the exporter's rounded origin and size, including at the frame boundary.
export function lensGeometry(rect: NormalizedRect, handle: BoxHandle, width: number, height: number, along: number) {
  const box = rectToEvenPixels(rect, width, height)
  const x = box.x + box.w * (handle.includes('w') ? 0 : handle.includes('e') ? 1 : along)
  const y = box.y + box.h * (handle.includes('n') ? 0 : handle.includes('s') ? 1 : along)
  return { box, x, y }
}
