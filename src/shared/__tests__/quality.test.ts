import { expect, it } from 'vitest'
import { qualityFor, qualityRange, videoMbps } from '../quality'
import { getEncoderFlags } from '../ffmpeg-args'

const source = { width: 1920, height: 1080, videoCodec: 'h264', fps: 120 }

it('uses a frame rate fallback when the video stream has no usable rate', () => {
  for (const videoBitrateBps of [undefined, NaN, Infinity, -1, 0]) {
    const clip = { ...source, videoBitrateBps }
    expect(qualityFor(clip, 30).bitrateMbps).toBe(10)
    expect(qualityFor(clip, 60).bitrateMbps).toBe(16)
    expect(qualityFor(clip, 120).bitrateMbps).toBe(24)
  }
  expect(qualityFor({ ...source, fps: 15 }, 60).bitrateMbps).toBe(8)
  expect(qualityFor({ ...source, fps: 30.01 }, 60).bitrateMbps).toBe(10)
})

it('matches video data per frame, allowing for resizing, repeated frames and the encoder limit', () => {
  const full = { ...source, videoBitrateBps: 36e6 }
  expect(qualityFor(full, 120).bitrateMbps).toBe(36)
  expect(qualityFor(full, 60).bitrateMbps).toBe(18)
  expect(qualityFor(full, 30).bitrateMbps).toBe(9)
  expect(qualityFor({ ...full, fps: 15, videoBitrateBps: 9e6 }, 30).bitrateMbps).toBe(9)
  expect(qualityFor({ ...full, width: 3840, height: 2160, videoBitrateBps: 80e6 }, 120).bitrateMbps).toBe(20)
  expect(qualityFor({ ...full, width: 640, height: 360, videoBitrateBps: 10e6 }, 120).bitrateMbps).toBe(20)
  expect(qualityFor({ ...full, videoBitrateBps: 100e6 }, 120).bitrateMbps).toBe(36)
  expect(qualityFor({ ...full, fps: 60, videoBitrateBps: 50e6 }, 60).bitrateMbps).toBe(24)
  expect(videoMbps(50)).toBe(40)
  expect(qualityFor({ ...full, videoCodec: 'hevc', videoBitrateBps: 8e6 }, 120).bitrateMbps).toBe(24)
})

it('keeps low settings local to one draft and carries the reduction across frame rate changes', () => {
  const reduced = qualityFor(source, 60, 0.5)
  expect(reduced).toEqual({ bitrateMbps: 8, qualityRatio: 0.5 })
  expect(qualityFor(source, 120, reduced.qualityRatio).bitrateMbps).toBe(12)
  expect(qualityFor(source, 60)).toEqual({ bitrateMbps: 16, qualityRatio: 1 })
  expect(qualityFor(source, 30, 0.1).bitrateMbps).toBe(4)
})

it('warns for low settings and never for the recommendation', () => {
  for (const fps of [30, 60, 120] as const) {
    for (const videoBitrateBps of [1e6, 8e6, 100e6, undefined]) {
      const { recommended, warnBelow } = qualityRange({ ...source, videoBitrateBps }, fps)
      expect(recommended).toBeGreaterThan(warnBelow)
      expect(warnBelow).toBeGreaterThan(videoMbps(0))
      expect(getEncoderFlags('libopenh264', recommended)).toContain(`${recommended}M`)
    }
  }
})
