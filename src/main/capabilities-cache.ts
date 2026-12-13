import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { release } from 'node:os'
import { dirname, join } from 'node:path'
import type { EngineCapabilities } from '@shared/types'

export const CAPABILITIES_CACHE_VERSION = 1
const CACHE_FILE_NAME = 'capabilities-cache.json'

export interface FileStamp {
  path: string
  size: number
  mtimeMs: number
}

export interface CapabilitiesFingerprint {
  version: number
  platform: NodeJS.Platform
  arch: string
  osRelease: string
  ffmpeg: FileStamp | null
  ffprobe: FileStamp | null
  whisper: FileStamp | null
  vadCli: FileStamp | null
  vulkanDll: FileStamp | null
}

interface CapabilitiesCacheFile {
  version: number
  fingerprint: CapabilitiesFingerprint
  capabilities: EngineCapabilities
}

function statFile(filePath: string | null | undefined): FileStamp | null {
  if (!filePath) return null
  try {
    const st = statSync(filePath)
    if (!st.isFile()) return null
    return { path: filePath, size: st.size, mtimeMs: st.mtimeMs }
  } catch {
    return null
  }
}

function sameStamp(a: FileStamp | null, b: FileStamp | null): boolean {
  if (a === null && b === null) return true
  if (a === null || b === null) return false
  return a.path === b.path && a.size === b.size && a.mtimeMs === b.mtimeMs
}

export function isCacheableCapabilities(caps: EngineCapabilities): boolean {
  return (
    caps.ffmpegFound &&
    caps.lgplVerified &&
    caps.lgplStatus === 'verified' &&
    !caps.encoderProbeIncomplete &&
    caps.selectedEncoder !== null &&
    Boolean(caps.ffmpegPath) &&
    Boolean(caps.ffprobePath)
  )
}

export function buildCapabilitiesFingerprint(paths: {
  ffmpegPath: string | null
  ffprobePath: string | null
  whisperPath: string | null
  vadCliPath: string | null
}): CapabilitiesFingerprint {
  const vulkanPath = paths.whisperPath ? join(dirname(paths.whisperPath), 'ggml-vulkan.dll') : null
  return {
    version: CAPABILITIES_CACHE_VERSION,
    platform: process.platform,
    arch: process.arch,
    osRelease: release(),
    ffmpeg: statFile(paths.ffmpegPath),
    ffprobe: statFile(paths.ffprobePath),
    whisper: statFile(paths.whisperPath),
    vadCli: statFile(paths.vadCliPath),
    vulkanDll: vulkanPath && existsSync(vulkanPath) ? statFile(vulkanPath) : null
  }
}

export function fingerprintsMatch(a: CapabilitiesFingerprint, b: CapabilitiesFingerprint): boolean {
  return (
    a.version === b.version &&
    a.platform === b.platform &&
    a.arch === b.arch &&
    a.osRelease === b.osRelease &&
    sameStamp(a.ffmpeg, b.ffmpeg) &&
    sameStamp(a.ffprobe, b.ffprobe) &&
    sameStamp(a.whisper, b.whisper) &&
    sameStamp(a.vadCli, b.vadCli) &&
    sameStamp(a.vulkanDll, b.vulkanDll)
  )
}

export function getCapabilitiesCachePath(userDataPath: string): string {
  return join(userDataPath, CACHE_FILE_NAME)
}

/**
 * Loads cached verified capabilities when every binary matches its recorded path, size, and mtime,
 * and no newly bundled binary supersedes a previously cached path.
 */
export function readCachedCapabilities(
  userDataPath: string | undefined,
  bundledPaths: {
    ffmpegPath: string | null
    ffprobePath: string | null
    whisperPath: string | null
    vadCliPath: string | null
  }
): EngineCapabilities | null {
  if (!userDataPath) return null
  const cachePath = getCapabilitiesCachePath(userDataPath)
  if (!existsSync(cachePath)) return null
  try {
    const parsed = JSON.parse(readFileSync(cachePath, 'utf8')) as Partial<CapabilitiesCacheFile>
    if (
      !parsed ||
      parsed.version !== CAPABILITIES_CACHE_VERSION ||
      !parsed.fingerprint ||
      !parsed.capabilities ||
      !isCacheableCapabilities(parsed.capabilities)
    ) {
      return null
    }
    const caps = parsed.capabilities
    // If a bundled binary exists now, the cache must point to that exact bundled path
    if (bundledPaths.ffmpegPath && caps.ffmpegPath !== bundledPaths.ffmpegPath) return null
    if (bundledPaths.ffprobePath && caps.ffprobePath !== bundledPaths.ffprobePath) return null
    if (bundledPaths.whisperPath !== caps.whisperPath) return null
    if (bundledPaths.vadCliPath !== caps.vadCliPath) return null

    const currentFp = buildCapabilitiesFingerprint({
      ffmpegPath: caps.ffmpegPath,
      ffprobePath: caps.ffprobePath,
      whisperPath: caps.whisperPath,
      vadCliPath: caps.vadCliPath
    })
    if (!currentFp.ffmpeg || !currentFp.ffprobe) return null
    if (!fingerprintsMatch(parsed.fingerprint, currentFp)) return null
    return caps
  } catch {
    return null
  }
}

export function writeCachedCapabilities(
  userDataPath: string | undefined,
  caps: EngineCapabilities
): void {
  if (!userDataPath || !isCacheableCapabilities(caps)) return
  try {
    mkdirSync(userDataPath, { recursive: true })
    const cachePath = getCapabilitiesCachePath(userDataPath)
    const tmpPath = `${cachePath}.tmp`
    const payload: CapabilitiesCacheFile = {
      version: CAPABILITIES_CACHE_VERSION,
      fingerprint: buildCapabilitiesFingerprint({
        ffmpegPath: caps.ffmpegPath,
        ffprobePath: caps.ffprobePath,
        whisperPath: caps.whisperPath,
        vadCliPath: caps.vadCliPath
      }),
      capabilities: caps
    }
    writeFileSync(tmpPath, JSON.stringify(payload), 'utf8')
    renameSync(tmpPath, cachePath)
  } catch {
    // Best-effort cache write
  }
}

export function invalidateCapabilitiesCache(userDataPath?: string): void {
  if (!userDataPath) return
  try {
    const cachePath = getCapabilitiesCachePath(userDataPath)
    if (existsSync(cachePath)) unlinkSync(cachePath)
  } catch {
    // Best-effort invalidation
  }
}
