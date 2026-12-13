import { describe, expect, it } from 'vitest'
import { buildCopyProxyArgs, buildProxyArgs } from '@shared/ffmpeg-args'
import { hasSeekableCadence, previewCopyTiming, type PreviewStream } from '../preview-copy'

const stream: PreviewStream = {
  codec_name: 'h264', profile: 'High', pix_fmt: 'yuv420p', field_order: 'progressive',
  width: 1920, height: 1080, color_range: 'tv', color_space: 'bt709', start_time: '0',
  bit_rate: '12000000', avg_frame_rate: '60/1', r_frame_rate: '60/1',
  time_base: '1/15360', nb_frames: '120'
}

describe('preview copy eligibility', () => {
  it('accepts standard or untagged SDR with an explicit TV range', () => {
    const expected = { frames: 120, fps: 60, ticksPerFrame: 256 }
    expect(previewCopyTiming(stream, 399_999_999)).toEqual(expected)
    expect(previewCopyTiming({ ...stream, color_space: undefined }, 1000)).toEqual(expected)
    expect(previewCopyTiming(stream, 400_000_000)).toBeUndefined()
  })

  it('keeps fractional frame rates', () => {
    expect(previewCopyTiming({
      ...stream, avg_frame_rate: '30000/1001', r_frame_rate: '30000/1001', time_base: '1/30000'
    }, 1000)).toEqual({ frames: 120, fps: 30000 / 1001, ticksPerFrame: 1001 })
  })

  it.each([
    { codec_name: 'hevc' }, { pix_fmt: 'yuv420p10le' }, { field_order: 'tt' },
    { width: 2560 }, { height: 1440 }, { color_range: 'pc' }, { color_range: undefined },
    { color_space: 'bt470bg' }, { color_transfer: 'smpte2084' }, { color_transfer: 'arib-std-b67' },
    { color_primaries: 'bt2020' }, { bit_rate: '25000000' }, { bit_rate: undefined },
    { avg_frame_rate: '59/1' }, { start_time: '1' }, { nb_frames: 'N/A' },
    { time_base: '1/1000' }, { side_data_list: [{ rotation: 90 }] }
  ])('uses the normal encoder for %o', (changes) => {
    expect(previewCopyTiming({ ...stream, ...changes }, 1000)).toBeUndefined()
  })
})

describe('preview packet timing', () => {
  const timing = { frames: 120, ticksPerFrame: 256, fps: 60 }
  const packets = Array.from({ length: 120 }, (_, i) =>
    `${i * 256},256,${i % 60 === 0 ? 'K' : '_'}__`)
  it('allows reordered frames and a one second keyframe interval', () => {
    const reordered = [...packets]
    ;[reordered[1], reordered[2]] = [reordered[2], reordered[1]]
    expect(hasSeekableCadence(reordered.join('\r\n'), timing)).toBe(true)
  })

  it.each([
    [0, '0,256,___'], [1, '512,256,___'], [2, '513,256,___'], [2, '512,255,___'],
    [2, 'N/A,256,___'], [60, '15360,256,___'], [3, '768,256,_D_']
  ] as const)('rejects invalid packet %i with data %s', (index, replacement) => {
    const changed = [...packets]
    changed[index] = replacement
    expect(hasSeekableCadence(changed.join('\n'), timing)).toBe(false)
  })

  it('rejects a truncated report or a long gap between keyframes', () => {
    expect(hasSeekableCadence(packets.slice(1).join('\n'), timing)).toBe(false)
    const late = [...packets]
    late[60] = '15360,256,___'
    late[61] = '15616,256,K__'
    expect(hasSeekableCadence(late.join('\n'), timing)).toBe(false)
  })

  it.each([true, false])('keeps audio mapping and fast start with hasAudio=%s', (hasAudio) => {
    const copy = buildCopyProxyArgs('in', 'out', hasAudio)
    const encoded = buildProxyArgs({ encoder: 'h264_nvenc', inputPath: 'in', outputPath: 'out', hasAudio })
    expect(copy.slice(copy.indexOf('-map'))).toEqual(encoded.slice(encoded.indexOf('-map')))
    expect(copy).toContain('+faststart')
    expect(copy[copy.indexOf('-c:v') + 1]).toBe('copy')
    expect(copy).not.toContain('-vf')
  })
})
