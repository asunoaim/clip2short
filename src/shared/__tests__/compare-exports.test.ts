import { expect, it } from 'vitest'
import { compareBoxes, compareTrack } from '../../../scripts/compare-exports.mjs'

function box(type: string, ...children: Buffer[]) {
  const data = Buffer.concat([Buffer.alloc(8), ...children])
  data.writeUInt32BE(data.length)
  data.write(type, 4)
  return data
}

it('locates changes in the second track even when the file size stays the same', () => {
  const make = (value: number) => box('moov', box('trak'), box('trak', box('mdhd', Buffer.from([value]))))
  expect(compareBoxes(make(1), make(2))).toEqual({
    identicalFile: false, added: [], removed: [], reordered: false, changed: ['moov/trak[2]/mdhd']
  })
  expect(compareBoxes(make(1), make(1)).identicalFile).toBe(true)
})

it('distinguishes moves, insertions and removals, including extended and end-of-file sizes', () => {
  const wide = box('free', Buffer.alloc(8))
  wide.writeUInt32BE(1)
  wide.writeBigUInt64BE(16n, 8)
  const media = box('mdat')
  media.writeUInt32BE(0)
  const before = Buffer.concat([wide, box('moov'), box('skip'), media])
  const after = Buffer.concat([box('moov'), wide, box('uuid'), media])
  expect(compareBoxes(before, after)).toMatchObject({
    added: ['uuid'], removed: ['skip'], reordered: true, changed: []
  })
})

it('rejects truncated headers and boxes extending outside their parent', () => {
  const bad = box('free')
  for (const size of [1, 7, 9]) {
    bad.writeUInt32BE(size)
    expect(() => compareBoxes(box('moov', bad), box('moov'))).toThrow()
  }
})

it('checks packet data, decoded content, timing and keyframes independently', () => {
  const stream = { index: 0, codec_type: 'video', avg_frame_rate: '60/1', time_base: '1/90000' }
  const packet = {
    stream_index: 0, pts_time: '0', dts_time: '0', duration_time: '0.016667', size: '32', data_hash: 'one', flags: 'K__'
  }
  const track = { stream, packets: [packet], decoded: 'pixels' }
  const retimed = { ...packet, pts_time: '0.010000', flags: '___' }
  expect(compareTrack(track, { ...track, packets: [retimed] })).toMatchObject({
    sameTiming: false, sameKeyframePositions: false, samePacketBytes: true, sameDecodedBytes: true
  })
  expect(compareTrack(track, { ...track, packets: [{ ...packet, data_hash: 'two' }] })).toMatchObject({
    sameTiming: true, sameKeyframePositions: true, samePacketBytes: false, sameDecodedBytes: true
  })
  expect(compareTrack(track, { ...track, packets: [{ ...packet, duration_time: undefined }] })).toMatchObject({
    sameTiming: null
  })
  expect(compareTrack(track, null)).toMatchObject({ after: null })
})
