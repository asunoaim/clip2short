import { expect, it } from 'vitest'
import { getDefaultLayout } from '@shared/layout'
import { framingHelp } from './layoutLabels'

it('offers zoom instead of moving a crop that already fits', () => {
  const portrait = getDefaultLayout('full', 1080, 1920)
  expect(framingHelp(portrait)).toContain('zoom in')
  expect(framingHelp(portrait)).not.toContain('Drag the blue box')
  const zoomed = { ...portrait, gameplayRect: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } }
  expect(framingHelp(zoomed)).toContain('Drag the blue box')
})

it('explains which part of the original appears throughout a cropped Short', () => {
  const help = framingHelp(getDefaultLayout('full'))
  expect(help).toContain('original video')
  expect(help).toContain('from start to finish')
})

it('only describes camera and crop controls available in the selected layout', () => {
  expect(framingHelp(getDefaultLayout('split'))).toContain('divider')
  expect(framingHelp(getDefaultLayout('pip'))).toContain('resize')
  expect(framingHelp(getDefaultLayout('blur'))).not.toMatch(/crop|camera/i)
  const wide = getDefaultLayout('wide-blur')
  expect(framingHelp(wide)).toContain('amber box')
  const hidden = framingHelp({ ...wide, wideBlurShowCam: false })
  expect(hidden).toContain('Show cam')
  expect(hidden).not.toContain('amber box')
})
