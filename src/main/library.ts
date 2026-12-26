import { createHash } from 'node:crypto'
import { constants, watch, type FSWatcher, readFileSync, renameSync } from 'node:fs'
import {
  copyFile,
  open,
  readFile,
  readdir,
  realpath,
  stat,
  unlink
} from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import {
  EMPTY_LIBRARY_FILE,
  MAX_LISTED_CLIPS,
  MAX_OWN_OUTPUTS,
  MAX_UNEDITED_SESSIONS,
  RECENT_MS,
  findRenamedFrom,
  hasExportName,
  isClipFileName,
  isClipKey,
  isInsideFolder,
  isSafeSegment,
  markOf,
  normalizePath,
  parseLibraryFile,
  pickPrunableSessions,
  type RecentDraft,
  type ClipCheck,
  type LibraryClip,
  type LibraryFile,
  type LibraryListing,
  type LibraryRecord,
  type LibraryThumb
} from '@shared/library'
import { sanitizeSession, type ShortList } from '@shared/session'
import { outputDuration } from '@shared/pauses'
import { isObj } from '@shared/layout'
import { errorMessage, writeAtomic, writeAtomicSync } from './fs-utils'
import { ThumbnailCache } from './thumbnail-cache'

const STAT_PARALLEL = 16

/**
 * libuv's exclusive-open flag (not exported by Node): opens with no sharing, so it fails with EBUSY
 * while any other program, such as a recording OBS, still has the file open.
 */
const UV_FS_O_EXLOCK = 0x10000000

const errorCode = (err: unknown): string => (err as NodeJS.ErrnoException)?.code ?? ''

export function clipKey(path: string, sizeBytes: number, mtimeMs: number): string {
  // Keyed by the path as listed (not its real path), so saved sessions keep matching
  return createHash('sha1')
    .update(`${normalizePath(path)}|${sizeBytes}|${mtimeMs}`)
    .digest('hex')
    .slice(0, 14)
}

async function isLocked(path: string): Promise<boolean> {
  try {
    await (await open(path, constants.O_RDONLY | UV_FS_O_EXLOCK)).close()
    return false
  } catch (err) {
    return errorCode(err) === 'EBUSY'
  }
}

interface OpenedClip {
  key: string
  session: unknown
  edited: boolean
}

interface LibraryOptions {
  userDataPath: string
  onError: (message: string) => void
  makeThumb: (path: string, jobId: string) => Promise<{ durationSec: number; jpeg: Uint8Array }>
}

function parseDraft(text: string) {
  try {
    const raw: unknown = JSON.parse(text)
    return isObj(raw) ? raw : null
  } catch {
    return null
  }
}

function countShorts(session: unknown) {
  const shorts = isObj(session) && session.shorts
  return isObj(shorts) && Array.isArray(shorts.before) && Array.isArray(shorts.after)
    ? 1 + shorts.before.length + shorts.after.length : 1
}

/** Lists a folder of clips on request and keeps the saved edits of clips opened from it. */
export class Library {
  private file: LibraryFile
  private readonly filePath: string
  private readonly sessionsDir: string
  readonly thumbnails: ThumbnailCache
  /** Clips of the latest listings, so a picture can only be asked for by key */
  private readonly listed = new Map<string, LibraryClip>()
  /** Sessions that could not be read: saving over them could destroy edits */
  private readonly unreadable = new Set<string>()
  private openKey: string | null = null
  private listId = 0
  private folderWatch?: FSWatcher
  private lastListing?: {
    dir: string
    modified: number
    showExports: boolean
    file: LibraryFile
    result: LibraryListing
  }
  /** The library file exists but could not be read: it must not be written over */
  private loadFailed = false
  private readonly runningThumbs = new Set<string>()
  private readonly saving = new Map<string, Promise<unknown>>()
  private commitChain: Promise<void> = Promise.resolve()
  private pendingCommit: LibraryFile | null = null
  private commitInFlight = false
  private commitFailed = false

  constructor(private readonly opts: LibraryOptions) {
    this.filePath = join(opts.userDataPath, 'library.json')
    this.sessionsDir = join(opts.userDataPath, 'sessions')
    this.thumbnails = new ThumbnailCache(join(opts.userDataPath, 'thumbs'))
    this.file = this.load()
  }

  private load(): LibraryFile {
    this.loadFailed = false
    let text: string | null = null
    try {
      text = readFileSync(this.filePath, 'utf8')
    } catch (err) {
      if (errorCode(err) !== 'ENOENT') {
        this.opts.onError(`Could not read ${basename(this.filePath)}: ${errorCode(err)}`)
        this.loadFailed = true
      }
      return EMPTY_LIBRARY_FILE
    }
    const parsed = parseLibraryFile(text)
    if (parsed) return parsed
    try {
      renameSync(this.filePath, `${this.filePath}.${Date.now()}.bak`)
    } catch (err) {
      this.opts.onError(`Could not back up the library file: ${errorCode(err)}`)
    }
    return EMPTY_LIBRARY_FILE
  }

  private retryLoad(): void {
    if (this.loadFailed) this.file = this.load()
  }

  private commitSync(next: LibraryFile): void {
    this.file = next
    if (this.loadFailed) return
    if (this.commitInFlight) {
      void this.commitAsync(next)
      return
    }
    try {
      writeAtomicSync(this.filePath, JSON.stringify(next))
    } catch (err) {
      this.opts.onError(`Could not save the library: ${errorMessage(err)}`)
    }
  }

  /** Serialized async write queue for library.json so edits never block the main process. */
  private commitAsync(next: LibraryFile): Promise<void> {
    this.file = next
    if (this.loadFailed) return Promise.resolve()
    this.pendingCommit = next
    const run = this.commitChain.then(async () => {
      const snapshot = this.pendingCommit
      if (!snapshot || this.loadFailed) return
      this.pendingCommit = null
      this.commitInFlight = true
      try {
        await writeAtomic(this.filePath, JSON.stringify(snapshot))
        this.commitFailed = false
      } catch (err) {
        this.commitFailed = true
        this.opts.onError(`Could not save the library: ${errorMessage(err)}`)
      } finally {
        this.commitInFlight = false
      }
    })
    this.commitChain = run
    return run
  }

  private patchRecord(key: string, patch: Partial<LibraryRecord>): Promise<void> {
    const record = this.file.clips[key]
    if (!record) return Promise.resolve()
    return this.commitAsync({ ...this.file, clips: { ...this.file.clips, [key]: { ...record, ...patch } } })
  }

  getFolder(): string | null {
    this.retryLoad()
    return this.file.folder
  }

  setFolder(folder: string): void {
    this.retryLoad()
    this.stopWatching()
    this.listId++
    this.listed.clear()
    this.commitSync({ ...this.file, folder })
  }

  /** Remembers a file Clip2Short wrote, so exports stay out of the list. */
  recordOwnOutput(path: string): Promise<void> {
    const own = normalizePath(path)
    return this.commitAsync({
      ...this.file,
      ownOutputs: [...this.file.ownOutputs.filter((p) => p !== own), own].slice(-MAX_OWN_OUTPUTS)
    })
  }

  stopWatching(): void {
    this.folderWatch?.close()
    this.folderWatch = undefined
    this.lastListing = undefined
  }

  // Replacing a file in place may leave the directory timestamp unchanged.
  // Notifications only invalidate the listing. They never trigger a background scan.
  private watchFolder(dir: string): FSWatcher | undefined {
    this.stopWatching()
    try {
      const invalidate = (): void => {
        if (this.folderWatch === watcher) this.stopWatching()
      }
      const watcher = watch(dir, { persistent: false }, invalidate)
      watcher.on('error', invalidate)
      this.folderWatch = watcher
      return watcher
    } catch {
      return undefined
    }
  }

  async list(subpathRaw: unknown, showExports: boolean, onFocus = false, page = 0): Promise<LibraryListing> {
    if (!Number.isSafeInteger(page) || page < 0) page = 0
    const id = ++this.listId
    this.retryLoad()
    // Marks of edits still being written belong in this list
    await this.flush()
    const { folder } = this.file
    const subpath = Array.isArray(subpathRaw) ? subpathRaw : []
    const empty: LibraryListing = { folder, subpath: [], folders: [], clips: [], hiddenExports: 0, moreClips: 0 }
    if (!folder) return empty
    if (!subpath.every(isSafeSegment)) return { ...empty, error: 'missing' }
    const dir = join(folder, ...subpath)
    let entries
    let watcher: FSWatcher | undefined
    let modified = 0
    const file = this.file
    try {
      if (!isInsideFolder(await realpath(folder), await realpath(dir))) return { ...empty, error: 'missing' }
      modified = (await stat(dir)).mtimeMs
      const cached = this.lastListing
      if (onFocus && cached && cached.dir === dir && cached.modified === modified &&
          cached.file === file && cached.showExports === showExports &&
          cached.result.offset === page * MAX_LISTED_CLIPS) return cached.result
      if (id === this.listId) watcher = this.watchFolder(dir)
      entries = await readdir(dir, { withFileTypes: true })
    } catch (err) {
      const gone = errorCode(err) === 'ENOENT' || errorCode(err) === 'ENOTDIR'
      return { ...empty, subpath, error: gone ? 'missing' : 'unreadable' }
    }

    const own = new Set(this.file.ownOutputs)
    const folders: string[] = []
    const names: { name: string; ownExport: boolean }[] = []
    let hiddenExports = 0
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!/^[.$]/.test(e.name)) folders.push(e.name)
      } else if (e.isFile() && isClipFileName(e.name)) {
        const ownExport = hasExportName(e.name) || own.has(normalizePath(join(dir, e.name)))
        if (ownExport) hiddenExports++
        if (!ownExport || showExports) names.push({ name: e.name, ownExport })
      }
    }

    const clips: LibraryClip[] = []
    let next = 0
    const worker = async (): Promise<void> => {
      while (next < names.length) {
        const { name, ownExport } = names[next++]
        const path = join(dir, name)
        try {
          const st = await stat(path)
          const key = clipKey(path, st.size, st.mtimeMs)
          const mark = markOf(this.file.clips[key])
          clips.push({
            key,
            path,
            name,
            sizeBytes: st.size,
            mtimeMs: st.mtimeMs,
            ...(mark ? { mark } : {}),
            ...(ownExport ? { ownExport } : {})
          })
        } catch {
          // Deleted or renamed while reading
        }
      }
    }
    await Promise.all(Array.from({ length: STAT_PARALLEL }, worker))
    // Concurrent file reads can finish in any order. Keep tied timestamps stable across pages.
    clips.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.name < b.name ? -1 : a.name === b.name ? 0 : 1))
    const lastPage = Math.max(0, Math.ceil(clips.length / MAX_LISTED_CLIPS) - 1)
    const offset = Math.min(page, lastPage) * MAX_LISTED_CLIPS
    const shown = clips.slice(offset, offset + MAX_LISTED_CLIPS)
    if (id === this.listId) {
      this.listed.clear()
      for (const clip of shown) this.listed.set(clip.key, clip)
    }
    const result = {
      folder,
      subpath,
      folders: folders.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
      clips: shown,
      hiddenExports,
      offset,
      moreClips: clips.length - shown.length - offset
    }
    if (id === this.listId && watcher && watcher === this.folderWatch) {
      this.lastListing = { dir, modified, showExports, file, result }
    }
    return result
  }

  /** Whether a clip can be opened now. Only a locked file that just changed counts as recording. */
  async check(path: string): Promise<ClipCheck> {
    try {
      const st = await stat(path)
      const recent = Math.abs(Date.now() - st.mtimeMs) < RECENT_MS
      return recent && (await isLocked(path)) ? 'recording' : 'ok'
    } catch (err) {
      return errorCode(err) === 'ENOENT' ? 'missing' : 'unreadable'
    }
  }

  /** 'later' when asking again after the next read can help; null when there is no picture. */
  async thumb(key: string, jobId: string): Promise<LibraryThumb | 'later' | null> {
    if (!isClipKey(key)) return 'later'
    const draft = this.file.clips[key]
    const path = this.listed.get(key)?.path ?? (draft?.edited ? draft.path : undefined)
    if (!path) return 'later'
    const cached = await this.thumbnails.lookup(key)
    if (cached) return cached
    try {
      const st = await stat(path)
      if (clipKey(path, st.size, st.mtimeMs) !== key) return 'later'
      // Cloud-only files hold no data on disk, and reading them would download them
      const cloudOnly = st.size > 0 && st.blocks === 0
      if (cloudOnly) return null
      if (Math.abs(Date.now() - st.mtimeMs) < RECENT_MS) return 'later'
      this.runningThumbs.add(jobId)
      const made = await this.opts.makeThumb(path, jobId).finally(() => {
        this.runningThumbs.delete(jobId)
      })
      return await this.thumbnails.store(key, made.durationSec, made.jpeg)
    } catch {
      return null
    }
  }

  isMakingThumb(jobId: string): boolean {
    return this.runningThumbs.has(jobId)
  }

  private sessionPath(key: string): string {
    return join(this.sessionsDir, `${key}.json`)
  }

  private async backUpSession(key: string): Promise<void> {
    const original = this.sessionPath(key)
    const bytes = await readFile(original)
    // Retrying a failed save can reuse a verified copy of the exact same draft.
    const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
    const backup = `${original}.${digest}.bak`
    try {
      await copyFile(original, backup, constants.COPYFILE_EXCL)
    } catch (err) {
      if (errorCode(err) !== 'EEXIST') throw err
    }
    if (!(await readFile(backup)).equals(bytes)) throw new Error('Could not verify the draft backup.')
  }

  /** The saved session, after setting aside a copy of anything that can't be read completely. */
  private async readSession(key: string, path: string): Promise<unknown> {
    this.unreadable.delete(key)
    let text: string
    try {
      text = await readFile(this.sessionPath(key), 'utf8')
    } catch (err) {
      if (errorCode(err) !== 'ENOENT') this.unreadable.add(key)
      return null
    }
    const raw = parseDraft(text)
    let lost = false
    const clean = sanitizeSession(raw, path, { onLoss: () => { lost = true } })
    if (!clean || lost) {
      try {
        await this.backUpSession(key)
      } catch {
        this.unreadable.add(key)
      }
    }
    return clean ? raw : null
  }

  async openClip(path: string, durationSec: number, draftKey?: string): Promise<OpenedClip | null> {
    let st
    try {
      st = await stat(path)
    } catch {
      return null
    }
    const key = clipKey(path, st.size, st.mtimeMs)
    if (draftKey !== undefined) {
      // Only a missing recording with the same file details can claim this draft.
      const draft = isClipKey(draftKey) && this.file.clips[draftKey]
      if (!draft || !draft.edited || draft.sizeBytes !== st.size || draft.mtimeMs !== st.mtimeMs ||
          Math.abs(draft.durationSec - durationSec) >= 0.1) return null
      if (key !== draftKey) {
        if (this.file.clips[key]?.edited || await this.draftSource(draftKey)) return null
        await this.saving.get(draftKey)
      }
    }
    await this.saving.get(key)
    let session = await this.readSession(key, path)
    if (this.unreadable.has(key)) return null
    if (draftKey !== undefined && key !== draftKey && session) return null
    const renamedFrom = session ? null
      : draftKey !== undefined ? (key === draftKey ? null : draftKey)
      : await this.findRenamed(key, st.size, st.mtimeMs, durationSec)
    if (renamedFrom) {
      try {
        // Keep the original until the updated library index is on disk.
        await copyFile(this.sessionPath(renamedFrom), this.sessionPath(key), constants.COPYFILE_EXCL)
        session = await this.readSession(key, path)
      } catch {
        // Opens with whatever was readable; the original session is untouched
      }
    }
    if (this.unreadable.has(key) || (draftKey !== undefined && !session)) return null
    const clips = { ...this.file.clips }
    const old = renamedFrom && session ? clips[renamedFrom] : clips[key]
    if (renamedFrom && session) delete clips[renamedFrom]
    this.openKey = key
    await this.commitAsync({
      ...this.file,
      clips: {
        ...clips,
        [key]: { ...old, path, sizeBytes: st.size, mtimeMs: st.mtimeMs, durationSec }
      }
    })
    if (renamedFrom && session && !this.commitFailed && !this.loadFailed) {
      await unlink(this.sessionPath(renamedFrom)).catch(() => {})
    }
    return { key, session, edited: !!session && old?.edited === true }
  }

  async recentDrafts(): Promise<RecentDraft[]> {
    await this.flush()
    const drafts: RecentDraft[] = Object.entries(this.file.clips)
      .flatMap(([key, record]) => record.edited && record.savedAt
        ? [{ key, path: record.path, name: basename(record.path), savedAt: record.savedAt, shortCount: record.shortCount }]
        : [])
      .sort((a, b) => b.savedAt - a.savedAt)
    // Only read older drafts that may contain more than one edit.
    for (const draft of drafts) {
      if (draft.shortCount === 1) continue
      try {
        const raw = parseDraft(await readFile(this.sessionPath(draft.key), 'utf8'))
        draft.shortCount = countShorts(raw)
        const list = sanitizeSession(raw, draft.path)?.shorts
        if (list && (list.before.length || list.after.length)) {
          draft.activeName = list.name
          draft.earlierShorts = [...list.before, ...list.after].map(({ id, name, edit }) => ({
            id, name, startSec: edit.trim.startSec, lengthSec: outputDuration(edit.trim)
          }))
        }
        const record = this.file.clips[draft.key]
        if (record?.savedAt === draft.savedAt) record.shortCount = draft.shortCount
      } catch {
        // Keep an unreadable draft available for recovery.
      }
    }
    return drafts
  }

  async draftSource(key: string): Promise<string | null> {
    const record = isClipKey(key) && this.file.clips[key]
    if (!record || !record.edited) return null
    try {
      const st = await stat(record.path)
      if (clipKey(record.path, st.size, st.mtimeMs) !== key) return null
      await stat(this.sessionPath(key))
      return record.path
    } catch {
      return null
    }
  }

  async removeDraft(key: string): Promise<boolean> {
    if (!isClipKey(key)) return false
    await this.saving.get(key)
    if (!this.file.clips[key]?.edited || this.loadFailed) return false
    try {
      await unlink(this.sessionPath(key))
    } catch (err) {
      if (errorCode(err) !== 'ENOENT') return false
    }
    const clips = { ...this.file.clips }
    delete clips[key]
    await this.commitAsync({ ...this.file, clips })
    return !this.commitFailed
  }

  private async findRenamed(
    key: string,
    sizeBytes: number,
    mtimeMs: number,
    durationSec: number
  ): Promise<string | null> {
    let newest: { key: string; mtimeMs: number } | null = null
    for (const match of findRenamedFrom(this.file.clips, key, { sizeBytes, mtimeMs, durationSec })) {
      const oldPath = this.file.clips[match].path
      try {
        await stat(oldPath)
        continue
      } catch (err) {
        if (errorCode(err) !== 'ENOENT') continue
      }
      try {
        // An unplugged drive also says "not found", but then its folder is gone too
        await readdir(dirname(oldPath))
        const saved = (await stat(this.sessionPath(match))).mtimeMs
        if (!newest || saved > newest.mtimeMs) newest = { key: match, mtimeMs: saved }
      } catch {
        // Folder gone, or nothing saved for that clip
      }
    }
    return newest?.key ?? null
  }

  /** Resolves when every save asked for so far is on disk. */
  async flush(): Promise<void> {
    await Promise.all(this.saving.values())
    await this.commitChain
  }

  /** Saves a clip's edits and returns the saved revision. False when the file changed since it was opened. */
  saveSession(key: string, session: unknown, edited: boolean): Promise<number | false> {
    if (!isClipKey(key) || !session || typeof session !== 'object') return Promise.resolve(false)
    // One write at a time per clip, in the order they were asked for
    const run = (this.saving.get(key) ?? Promise.resolve()).then(() => this.write(key, session, edited))
    const settled = run
      .catch(() => {})
      .then(() => {
        if (this.saving.get(key) === settled) this.saving.delete(key)
      })
    this.saving.set(key, settled)
    return run.catch((err): false => {
      this.opts.onError(`Could not save edits: ${errorMessage(err)}`)
      return false
    })
  }

  private async write(key: string, session: object, edited: boolean): Promise<number | false> {
    const record = this.file.clips[key]
    if (this.loadFailed || !record || this.unreadable.has(key)) return false
    try {
      const st = await stat(record.path)
      if (st.size !== record.sizeBytes || st.mtimeMs !== record.mtimeMs) return false
    } catch {
      return false
    }
    let stillEdited = edited || record.edited === true
    if (!stillEdited) {
      try {
        // A missing or unknown mark (older sessions) counts as edited
        stillEdited = parseDraft(await readFile(this.sessionPath(key), 'utf8'))?.edited !== false
      } catch (err) {
        stillEdited = errorCode(err) !== 'ENOENT'
      }
    }
    const shortCount = countShorts(session)
    const { saved, switched } = (record.shortCount ?? 1) > 1 || shortCount > 1
      ? await this.preserveEarlierShorts(key, session)
      : { saved: session, switched: false }
    await writeAtomic(this.sessionPath(key), JSON.stringify({ ...saved, edited: stillEdited }))
    // An earlier edit should never inherit the Exported label from the one it replaced.
    const rev = edited || switched ? (record.rev ?? 0) + 1 : (record.rev ?? 1)
    await this.patchRecord(key, { rev, shortCount, ...(stillEdited ? { edited: true, savedAt: Date.now() } : {}) })
    if (this.commitFailed) return false
    void this.pruneSessions()
    return rev
  }

  /** Keep inactive edits exactly as saved, including fields this version doesn't read. */
  private async preserveEarlierShorts(key: string, session: object) {
    const unchanged = { saved: session, switched: false }
    const text = await readFile(this.sessionPath(key), 'utf8').catch(err => {
      if (errorCode(err) !== 'ENOENT') throw err
      return null
    })
    if (text === null) return unchanged
    const previous = parseDraft(text)
    if (!previous) {
      // The index can still list several edits after readSession recovered a broken file.
      await this.backUpSession(key)
      return unchanged
    }
    if (countShorts(previous) <= 1) return unchanged
    const next = (session as { shorts?: ShortList }).shorts
    let damaged = false
    const saved = sanitizeSession(previous, this.file.clips[key].path, { onLoss: () => { damaged = true } })?.shorts
    // readSession already backed up the damaged file before recovering its valid edits.
    if (!saved || damaged) return { saved: { ...session, earlierShortsBackedUp: true }, switched: false }
    const expected = new Set([saved.id, ...saved.before.map(row => row.id), ...saved.after.map(row => row.id)])
    if (!next || !expected.delete(next.id)) throw new Error('The saved Short has changed.')
    const inactive = [...next.before, ...next.after]
    if (inactive.some(row => !expected.delete(row.id)) || expected.size) {
      throw new Error('Could not keep all earlier Shorts.')
    }
    if (previous.earlierShortsBackedUp !== true) await this.backUpSession(key)
    const list = previous.shorts as ShortList
    const original = new Map([...list.before, ...list.after].map(row => [row.id, row]))
    const preserve = (rows: ShortList['before']) => rows.map(row => original.get(row.id) ?? row)
    return {
      switched: next.id !== saved.id,
      saved: {
        ...session, earlierShortsBackedUp: true,
        shorts: { ...next, before: preserve(next.before), after: preserve(next.after) }
      }
    }
  }

  markExported(key: string, rev: number): Promise<void> {
    if (isClipKey(key) && Number.isInteger(rev)) return this.patchRecord(key, { exportedRev: rev })
    return Promise.resolve()
  }

  private async pruneSessions(): Promise<void> {
    try {
      const names = (await readdir(this.sessionsDir)).filter((n) => n.endsWith('.json') && isClipKey(n.slice(0, -5)))
      const uneditedRecords = names.filter((n) => !this.file.clips[n.slice(0, 14)]?.edited)
      if (uneditedRecords.length <= MAX_UNEDITED_SESSIONS) return
      const sessions = []
      for (const name of uneditedRecords) {
        const path = join(this.sessionsDir, name)
        const raw = JSON.parse(await readFile(path, 'utf8').catch(() => '{}')) as { edited?: unknown }
        sessions.push({
          key: name.slice(0, 14),
          edited: raw.edited !== false,
          mtimeMs: (await stat(path)).mtimeMs
        })
      }
      for (const key of pickPrunableSessions(sessions, this.openKey)) await unlink(this.sessionPath(key))
    } catch {
      // Best effort: keeping a session is always safe
    }
  }
}
