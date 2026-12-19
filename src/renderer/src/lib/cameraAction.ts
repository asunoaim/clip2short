import { layoutShowsCam, rectIou } from '@shared/layout'
import type { FacecamDetection, LayoutConfig } from '@shared/types'

export function cameraAction(layout: LayoutConfig, found: FacecamDetection, trigger: 'open' | 'manual') {
  if (trigger === 'open' || !layoutShowsCam(layout)) return 'suggested'
  if (rectIou(layout.camBox ?? layout.facecamRect, found.rect) > 0.95) return 'same'
  // Find cam can refine a visible camera, but uncertain crops still need confirmation.
  return found.source === 'face' && found.hasBorder ? 'apply' : 'suggested'
}
