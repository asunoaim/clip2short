import { expect, it } from 'vitest'
import { buildProxyArgs, buildVideoFilter } from '@shared/ffmpeg-args'
import { getDefaultLayout } from '@shared/layout'
import type { ClipMetadata } from '@shared/types'
import { displaySize } from '../display-size'

const stream = { width: 1920, height: 1080 }
const turned = (rotation: number) => ({ ...stream, side_data_list: [{ side_data_type: 'Display Matrix', rotation }] })

it.each([
  [stream, 1920, 1080], [turned(0), 1920, 1080], [turned(180), 1920, 1080], [turned(-180), 1920, 1080],
  [turned(90), 1080, 1920], [turned(-90), 1080, 1920], [turned(270), 1080, 1920],
  [{ ...stream, side_data_list: [{ side_data_type: 'CPB properties' }] }, 1920, 1080],
  [{ ...stream, sample_aspect_ratio: '0:1' }, 1920, 1080], [{ ...stream, sample_aspect_ratio: '1216:1215' }, 1920, 1080]
])('uses the size a player shows', (video, width, height) => {
  expect(displaySize(video)).toEqual({ width, height })
})

it('stretches non-square pixels before rotating', () => {
  const wide = { width: 1440, height: 1080, sample_aspect_ratio: '4:3' }
  expect(displaySize(wide)).toEqual({ width: 1920, height: 1080, nonSquarePixels: true })
  expect(displaySize({ ...wide, ...{ side_data_list: [{ rotation: 90 }] } })).toEqual({ width: 1080, height: 1920, nonSquarePixels: true })
  expect(displaySize({ width: 720, height: 576, sample_aspect_ratio: '8:9' })).toEqual({ width: 720, height: 648, nonSquarePixels: true })
})

it('resizes stretched frames first and leaves ordinary recordings alone', () => {
  const clip = { width: 1920, height: 1080, isHdr: false } as ClipMetadata
  const layout = getDefaultLayout('full', 1920, 1080)
  expect(buildVideoFilter(clip, layout, 60)).toMatch(/^\[0:v\]fps=60,crop=/)
  expect(buildVideoFilter({ ...clip, nonSquarePixels: true }, layout, 60)).toMatch(/^\[0:v\]scale=1920:1080:flags=lanczos,setsar=1,fps=60,crop=/)
  const proxy = { inputPath: 'in', outputPath: 'out', encoder: 'libopenh264', hasAudio: false } as const
  expect(buildProxyArgs(proxy).join(' ')).toContain('scale=-2:720:flags=bilinear,format')
  expect(buildProxyArgs({ ...proxy, resizeTo: clip }).join(' ')).toContain('scale=1280:720:flags=bilinear,setsar=1,format')
})
