import { readFileSync, statSync } from 'node:fs'
import { release } from 'node:os'
import { dirname, join } from 'node:path'
import type { EngineCapabilities } from '@shared/types'
import { safeUnlink, writeAtomicSync } from './fs-utils'

const CAPABILITIES_CACHE_VERSION = 1
const CACHE_FILE_NAME = 'capabilities-cache.json'
const STAMP_KEYS = ['ffmpeg', 'ffprobe', 'whisper', 'vadCli', 'vulkanDll'] as const

type BinaryPaths = Pick<EngineCapabilities, 'ffmpegPath' | 'ffprobePath' | 'whisperPath' | 'vadCliPath'>

interface FileStamp {
  path: string
  size: number
  mtimeMs: number
}

interface CapabilitiesFingerprint {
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
    return st.isFile() ? { path: filePath, size: st.size, mtimeMs: st.mtimeMs } : null
  } catch {
    return null
  }
}

function sameStamp(a: FileStamp | null, b: FileStamp | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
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

function buildFingerprint(paths: BinaryPaths): CapabilitiesFingerprint {
  return {
    version: CAPABILITIES_CACHE_VERSION,
    platform: process.platform,
    arch: process.arch,
    osRelease: release(),
    ffmpeg: statFile(paths.ffmpegPath),
    ffprobe: statFile(paths.ffprobePath),
    whisper: statFile(paths.whisperPath),
    vadCli: statFile(paths.vadCliPath),
    vulkanDll: statFile(paths.whisperPath ? join(dirname(paths.whisperPath), 'ggml-vulkan.dll') : null)
  }
}

function fingerprintsMatch(a: CapabilitiesFingerprint, b: CapabilitiesFingerprint): boolean {
  return (
    a.version === b.version &&
    a.platform === b.platform &&
    a.arch === b.arch &&
    a.osRelease === b.osRelease &&
    STAMP_KEYS.every((k) => sameStamp(a[k], b[k]))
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
  bundledPaths: BinaryPaths
): EngineCapabilities | null {
  if (!userDataPath) return null
  try {
    const parsed = JSON.parse(readFileSync(getCapabilitiesCachePath(userDataPath), 'utf8')) as Partial<CapabilitiesCacheFile>
    const caps = parsed?.capabilities
    if (
      parsed?.version !== CAPABILITIES_CACHE_VERSION ||
      !parsed.fingerprint ||
      !caps ||
      !isCacheableCapabilities(caps)
    ) {
      return null
    }
    // If a bundled binary exists now, the cache must point to that exact bundled path
    if (bundledPaths.ffmpegPath && caps.ffmpegPath !== bundledPaths.ffmpegPath) return null
    if (bundledPaths.ffprobePath && caps.ffprobePath !== bundledPaths.ffprobePath) return null
    if (bundledPaths.whisperPath !== caps.whisperPath) return null
    if (bundledPaths.vadCliPath !== caps.vadCliPath) return null

    const currentFp = buildFingerprint(caps)
    if (!currentFp.ffmpeg || !currentFp.ffprobe || !fingerprintsMatch(parsed.fingerprint, currentFp)) {
      return null
    }
    return caps
  } catch {
    return null
  }
}

export function writeCachedCapabilities(userDataPath: string | undefined, caps: EngineCapabilities): void {
  if (!userDataPath || !isCacheableCapabilities(caps)) return
  try {
    const payload: CapabilitiesCacheFile = {
      version: CAPABILITIES_CACHE_VERSION,
      fingerprint: buildFingerprint(caps),
      capabilities: caps
    }
    writeAtomicSync(getCapabilitiesCachePath(userDataPath), JSON.stringify(payload))
  } catch {
    // Best-effort cache write
  }
}

export function invalidateCapabilitiesCache(userDataPath?: string): void {
  if (userDataPath) safeUnlink(getCapabilitiesCachePath(userDataPath))
}
