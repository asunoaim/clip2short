import { expect, it } from 'vitest'
import { sourceVideoBitrate } from '../source-bitrate'

const video = { index: 0, codec_type: 'video' }
const mic = { index: 1, codec_type: 'audio' }
const game = { index: 2, codec_type: 'audio', bit_rate: '192000' }

it('uses the original video stream or its Matroska tag before any total', () => {
  const format = { bit_rate: '20000000' }
  expect(sourceVideoBitrate({ streams: [{ ...video, bit_rate: '9500000' }, mic], format }, 0)).toBe(9500000)
  expect(sourceVideoBitrate({ streams: [{ ...video, tags: { BPS: '8500000' } }], format }, 0)).toBe(8500000)
})

it('subtracts each audio track once, including a track measured from Matroska packets', () => {
  const packets = [
    { stream_index: 0, duration_time: '0.017', size: '90000' },
    { stream_index: 1, duration_time: '0.25', size: '4000' },
    { stream_index: 2, duration_time: '0.25', size: '5000' }
  ]
  const streams = [video, mic, game]
  expect(sourceVideoBitrate({ streams, packets, format: { bit_rate: '10320000' } }, 0)).toBe(10000000)
  expect(sourceVideoBitrate({ streams, packets, format: { duration: '8' } }, 10320000)).toBe(10000000)
  expect(sourceVideoBitrate({ streams: [video], format: { duration: '2' } }, 1000000)).toBe(4000000)
})

it('falls back to frame rate when the video share is uncertain', () => {
  const format = { bit_rate: '8000000' }
  expect(sourceVideoBitrate({ streams: [video, mic], format }, 0)).toBeUndefined()
  expect(sourceVideoBitrate({ streams: [video, { ...video, index: 1 }], format }, 0)).toBeUndefined()
  expect(sourceVideoBitrate({ streams: [video, game], format: { bit_rate: '800' } }, 0)).toBeUndefined()
  expect(sourceVideoBitrate({ streams: [video], format: { duration: 'N/A' } }, 0)).toBeUndefined()
})
