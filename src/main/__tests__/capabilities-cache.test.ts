import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { EngineCapabilities } from '@shared/types'
import {
  getCapabilitiesCachePath,
  invalidateCapabilitiesCache,
  isCacheableCapabilities,
  readCachedCapabilities,
  writeCachedCapabilities
} from '../capabilities-cache'

let dir: string
let ffmpegPath: string
let ffprobePath: string
let whisperPath: string
let vadCliPath: string

function makeCaps(overrides: Partial<EngineCapabilities> = {}): EngineCapabilities {
  return {
    ffmpegPath,
    ffprobePath,
    ffmpegFound: true,
    selectedEncoder: 'h264_nvenc',
    availableEncoders: ['h264_nvenc', 'h264_mf'],
    lgplVerified: true,
    lgplStatus: 'verified',
    encoderProbeIncomplete: false,
    whisperFound: true,
    whisperPath,
    vadCliPath,
    whisperBackend: 'vulkan',
    whisperDeviceName: 'Test GPU (Vulkan)',
    whisperDeviceIndex: 0,
    installedModels: ['small-q5_1'],
    vadModelInstalled: true,
    ...overrides
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'c2s-caps-cache-'))
  ffmpegPath = join(dir, 'ffmpeg.exe')
  ffprobePath = join(dir, 'ffprobe.exe')
  whisperPath = join(dir, 'whisper-cli.exe')
  vadCliPath = join(dir, 'whisper-vad.exe')
  writeFileSync(ffmpegPath, 'ffmpeg-bin-v1')
  writeFileSync(ffprobePath, 'ffprobe-bin-v1')
  writeFileSync(whisperPath, 'whisper-bin-v1')
  writeFileSync(vadCliPath, 'vad-bin-v1')
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('capabilities disk cache', () => {
  it('stores and restores verified capabilities when binaries are unchanged', () => {
    const caps = makeCaps()
    writeCachedCapabilities(dir, caps)
    expect(existsSync(getCapabilitiesCachePath(dir))).toBe(true)

    const loaded = readCachedCapabilities(dir, { ffmpegPath, ffprobePath, whisperPath, vadCliPath })
    expect(loaded).toEqual(caps)
  })

  it('misses when any binary changes on disk or cache is invalidated', () => {
    const caps = makeCaps()
    writeCachedCapabilities(dir, caps)

    // Modify binary size so fingerprint changes
    writeFileSync(ffmpegPath, 'ffmpeg-bin-v2-longer')
    expect(
      readCachedCapabilities(dir, { ffmpegPath, ffprobePath, whisperPath, vadCliPath })
    ).toBeNull()

    // Re-cache with new binary, then invalidate explicitly
    writeCachedCapabilities(dir, caps)
    expect(
      readCachedCapabilities(dir, { ffmpegPath, ffprobePath, whisperPath, vadCliPath })
    ).not.toBeNull()
    invalidateCapabilitiesCache(dir)
    expect(
      readCachedCapabilities(dir, { ffmpegPath, ffprobePath, whisperPath, vadCliPath })
    ).toBeNull()
  })

  it('never caches unverified or incomplete capability results', () => {
    expect(isCacheableCapabilities(makeCaps({ lgplVerified: false, lgplStatus: 'unknown' }))).toBe(false)
    expect(isCacheableCapabilities(makeCaps({ encoderProbeIncomplete: true }))).toBe(false)
    expect(isCacheableCapabilities(makeCaps({ selectedEncoder: null }))).toBe(false)

    writeCachedCapabilities(dir, makeCaps({ encoderProbeIncomplete: true }))
    expect(existsSync(getCapabilitiesCachePath(dir))).toBe(false)
  })

  it('misses when a bundled binary supersedes a previously cached path', () => {
    writeCachedCapabilities(dir, makeCaps())
    const newerBundled = join(dir, 'ffmpeg-bundled.exe')
    writeFileSync(newerBundled, 'bundled')
    expect(
      readCachedCapabilities(dir, {
        ffmpegPath: newerBundled,
        ffprobePath,
        whisperPath,
        vadCliPath
      })
    ).toBeNull()
  })
})
