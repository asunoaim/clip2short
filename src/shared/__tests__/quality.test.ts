import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { estimateExportSize, qualityFor, qualityRange, videoMbps } from '../quality'
import { exportAudioTracks, getEncoderFlags } from '../ffmpeg-args'
import { outputDuration } from '../pauses'
import { formatFileSize } from '../timecode'

const source = { width: 1920, height: 1080, videoCodec: 'h264', fps: 120 }

// Check the resulting video too, in case a future OpenH264 build lifts its 60 fps limit.
const ffmpeg = resolve('vendor/ffmpeg/bin/ffmpeg.exe')
it.runIf(process.platform === 'win32' && existsSync(ffmpeg))('keeps 120 fps software video near 4 Mbps', () => {
  const video = execFileSync(ffmpeg, [
    '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=120:duration=2',
    ...getEncoderFlags('libopenh264', { fps: 120, bitrateMbps: 4 }),
    '-f', 'h264', 'pipe:1'
  ], { maxBuffer: 4 * 1024 * 1024, timeout: 15_000 })
  const mbps = video.length * 8 / 2 / 1e6
  expect(mbps).toBeGreaterThan(3.2)
  expect(mbps).toBeLessThan(4.8)
}, 20_000)

it('estimates the finished size after trimming and cutting pauses, with one mixed audio stream', () => {
  const seconds = outputDuration({
    startSec: 4, endSec: 19,
    pauses: { audioIndex: 0, paddingSec: 0, cuts: [{ startSec: 9, endSec: 12 }] }
  })
  const mix = [0, 1].map(audioIndex => ({ audioIndex, enabled: true, gain: 1 }))
  const { bytes, savingsPercent } = estimateExportSize(seconds, 16, 16, exportAudioTracks(2, mix).length > 0)
  expect(savingsPercent).toBe(0)
  expect(bytes).toBe(24_288_000)
  expect(formatFileSize(bytes, { approximate: true })).toBe('23 MB')
  expect(formatFileSize(bytes)).toBe('23.2 MB')
})

it('omits audio when muted or missing and keeps small estimates readable', () => {
  const mix = [{ audioIndex: 0, enabled: false, gain: 1 }, { audioIndex: 1, enabled: true, gain: 1 }]
  expect(exportAudioTracks(1, mix)).toHaveLength(0)
  expect(exportAudioTracks(0, mix)).toHaveLength(0)
  const { bytes } = estimateExportSize(0.5, 4, 16, false)
  expect(bytes).toBe(250_000)
  expect(formatFileSize(bytes, { approximate: true })).toBe('0.2 MB')
  expect(formatFileSize(estimateExportSize(600, 16, 16, false).bytes, { approximate: true })).toBe('1.12 GB')
})

it('compares the total sizes at the selected and recommended rates before rounding', () => {
  expect(estimateExportSize(45, 10, 16, true)).toEqual({ bytes: 57_330_000, savingsPercent: 37 })
  expect(estimateExportSize(45, 10, 16, false)).toEqual({ bytes: 56_250_000, savingsPercent: 38 })
  expect(estimateExportSize(0, 10, 16, true).savingsPercent).toBe(37)
})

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
    }
  }
})
