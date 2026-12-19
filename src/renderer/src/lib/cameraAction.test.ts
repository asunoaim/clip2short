import { expect, it } from 'vitest'
import { getDefaultLayout } from '@shared/layout'
import type { FacecamDetection } from '@shared/types'
import { cameraAction } from './cameraAction'

const face: FacecamDetection = {
  source: 'face', hasBorder: true, rect: { x: 0.7, y: 0.1, w: 0.2, h: 0.2 }
}
const handcam: FacecamDetection = { ...face, source: 'box' }

it('only suggests crops when opening a recording, even for bordered faces', () => {
  for (const found of [face, handcam, { ...face, hasBorder: false }]) {
    expect(cameraAction(getDefaultLayout('full'), found, 'open')).toBe('suggested')
    expect(cameraAction(getDefaultLayout('split'), found, 'open')).toBe('suggested')
  }
})

it('asks before Find cam would switch layouts', () => {
  for (const mode of ['full', 'blur', 'wide-blur'] as const) {
    const layout = { ...getDefaultLayout(mode), wideBlurShowCam: false }
    expect(cameraAction(layout, face, 'manual')).toBe('suggested')
  }
})

it('keeps Find cam behavior for an existing camera', () => {
  const layout = getDefaultLayout('pip')
  expect(cameraAction(layout, face, 'manual')).toBe('apply')
  expect(cameraAction(layout, handcam, 'manual')).toBe('suggested')
  expect(cameraAction(layout, { ...face, hasBorder: false }, 'manual')).toBe('suggested')
  expect(cameraAction(layout, { ...face, rect: layout.facecamRect }, 'manual')).toBe('same')
})
