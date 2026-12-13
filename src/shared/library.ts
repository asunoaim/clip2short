/**
 * Rules for the clip library: which files it lists, where it may look, and what it stores.
 * File access lives in src/main/library.ts; everything here is pure and unit tested.
 */

/** `Exported` wins only while the exported revision is the saved one */
export type LibraryMark = 'edited' | 'exported'

export interface LibraryClip {
  /** Hash of path, size and modified time: a file with new content gets a new key */
  key: string
  path: string
  name: string
  sizeBytes: number
  mtimeMs: number
  mark?: LibraryMark
  /** One of Clip2Short's own exports (listed only on request) */
  ownExport?: boolean
}

export interface LibraryListing {
  folder: string | null
  /** Subfolder names from the library folder down to the listed one */
  subpath: string[]
  folders: string[]
  clips: LibraryClip[]
  hiddenExports: number
  /** Index of the first displayed clip in the sorted folder. */
  offset?: number
  /** Clips found beyond the listed ones */
  moreClips: number
  error?: 'missing' | 'unreadable'
}

export type ClipCheck = 'ok' | 'missing' | 'unreadable' | 'recording'

export interface LibraryThumb {
  durationSec: number
  /** Local media URL of a cached JPEG */
  image: string
}

/** What the library remembers about a clip that was opened from it. */
export interface RecentDraft {
  key: string
  path: string
  name: string
  shortCount?: number
  savedAt: number
}

export interface LibraryRecord {
  shortCount?: number
  savedAt?: number
  path: string
  sizeBytes: number
  mtimeMs: number
  durationSec: number
  /** Raised by every save that holds a user's edit */
  rev?: number
  exportedRev?: number
  edited?: boolean
}

export interface LibraryFile {
  version: 1
  folder: string | null
  ownOutputs: string[]
  clips: Record<string, LibraryRecord>
}

export const EMPTY_LIBRARY_FILE: LibraryFile = { version: 1, folder: null, ownOutputs: [], clips: {} }

export const EMPTY_LISTING: LibraryListing = {
  folder: null,
  subpath: [],
  folders: [],
  clips: [],
  hiddenExports: 0,
  moreClips: 0
}

export const MAX_LISTED_CLIPS = 1000
export const MAX_OWN_OUTPUTS = 1000
export const MAX_UNEDITED_SESSIONS = 500
/** A file that changed this recently may still be recording */
export const RECENT_MS = 10_000

const KEY_RE = /^[0-9a-f]{14}$/
const VIDEO_FILE_RE = /\.(mp4|mkv|mov|webm|avi|m4v)$/i
const PARTIAL_RE = /\.part\.[a-z0-9]+$/i
const OWN_NAME_RE = /_short(_\d+)?\.mp4$/i

export function isClipKey(key: unknown): key is string {
  return typeof key === 'string' && KEY_RE.test(key)
}

export function normalizePath(path: string): string {
  return path.replace(/\//g, '\\').toLowerCase()
}

/** Video files the library lists (unfinished exports are never listed). */
export function isClipFileName(name: string): boolean {
  return VIDEO_FILE_RE.test(name) && !PARTIAL_RE.test(name)
}

export function hasExportName(name: string): boolean {
  return OWN_NAME_RE.test(name)
}

/** Whether `target` is `root` or below it. Both must be resolved (real) paths. */
export function isInsideFolder(root: string, target: string): boolean {
  const trim = (p: string): string => normalizePath(p).replace(/\\+$/, '')
  const r = trim(root)
  const t = trim(target)
  return t === r || t.startsWith(`${r}\\`)
}

/** Folder names that can be one path segment; anything that could climb or jump is refused. */
export function isSafeSegment(name: unknown): name is string {
  return typeof name === 'string' && name !== '' && name !== '.' && name !== '..' && !/[\\/:\0]/.test(name)
}

export function markOf(record: LibraryRecord | undefined): LibraryMark | undefined {
  if (!record) return undefined
  if (record.exportedRev !== undefined && record.exportedRev === record.rev) return 'exported'
  return record.edited ? 'edited' : undefined
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

function sanitizeRecord(raw: unknown): LibraryRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const d = raw as Record<string, unknown>
  if (typeof d.path !== 'string' || !isNum(d.sizeBytes) || !isNum(d.mtimeMs) || !isNum(d.durationSec)) {
    return null
  }
  return {
    path: d.path,
    sizeBytes: d.sizeBytes,
    mtimeMs: d.mtimeMs,
    durationSec: d.durationSec,
    ...(isNum(d.shortCount) && Number.isSafeInteger(d.shortCount) && d.shortCount > 0
      ? { shortCount: d.shortCount } : {}),
    ...(isNum(d.savedAt) ? { savedAt: d.savedAt } : {}),
    ...(isNum(d.rev) ? { rev: d.rev } : {}),
    ...(isNum(d.exportedRev) ? { exportedRev: d.exportedRev } : {}),
    ...(d.edited === true ? { edited: true } : {})
  }
}

function sanitizeOutputs(raw: unknown): string[] {
  return (Array.isArray(raw) ? raw : [])
    .filter((s): s is string => typeof s === 'string')
    .slice(-MAX_OWN_OUTPUTS)
}

/** Null when the stored text is not a usable library file. */
export function parseLibraryFile(text: string): LibraryFile | null {
  try {
    const d = JSON.parse(text) as Record<string, unknown>
    if (!d || typeof d !== 'object' || d.version !== 1) return null
    const clips: Record<string, LibraryRecord> = {}
    if (d.clips && typeof d.clips === 'object') {
      for (const [key, value] of Object.entries(d.clips)) {
        const record = isClipKey(key) ? sanitizeRecord(value) : null
        if (record) clips[key] = record
      }
    }
    return {
      version: 1,
      folder: typeof d.folder === 'string' && d.folder ? d.folder : null,
      ownOutputs: sanitizeOutputs(d.ownOutputs),
      clips
    }
  } catch {
    return null
  }
}

/** The one remembered clip a renamed or moved file can be, by size, time and length. */
export function findRenamedFrom(
  clips: Record<string, LibraryRecord>,
  key: string,
  file: { sizeBytes: number; mtimeMs: number; durationSec: number }
): string[] {
  return Object.entries(clips)
    .filter(
      ([k, c]) =>
        k !== key &&
        c.rev !== undefined &&
        c.sizeBytes === file.sizeBytes &&
        c.mtimeMs === file.mtimeMs &&
        Math.abs(c.durationSec - file.durationSec) < 0.1
    )
    .map(([k]) => k)
}

/** Sessions that may be deleted: only those without any edit, oldest first, beyond the limit. */
export function pickPrunableSessions(
  sessions: { key: string; edited: boolean; mtimeMs: number }[],
  openKey: string | null,
  limit = MAX_UNEDITED_SESSIONS
): string[] {
  const unedited = sessions.filter((s) => !s.edited && s.key !== openKey)
  return unedited
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(limit)
    .map((s) => s.key)
}
