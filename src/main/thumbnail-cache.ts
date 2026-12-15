import { lstat, readFile, readdir, unlink, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { isClipKey, type LibraryThumb } from '@shared/library'
import { writeAtomic } from './fs-utils'

const MAX_THUMBS = 500
const MAX_THUMB_BYTES = 2_000_000

export function parsePictureDuration(stderr: string): number {
  const match = /^\s*Duration: (\d+):([0-5]\d):([0-5]\d(?:\.\d+)?)(?:,|\s|$)/m.exec(stderr)
  if (!match) return 0
  const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
  return Number.isFinite(seconds) ? seconds : 0
}

export function thumbnailKey(url: URL): string | null {
  if (url.protocol !== 'media:' || url.host !== 'thumb' || url.username || url.password || url.search) return null
  return /^\/([0-9a-f]{14})\.jpg$/.exec(url.pathname)?.[1] ?? null
}

function describe(key: string, durationSec: number): LibraryThumb {
  return { image: `media://thumb/${key}.jpg`, durationSec }
}

export class ThumbnailCache {
  private readonly durations = new Map<string, number>()
  private readonly index: string
  private loading?: Promise<void>
  private writes = Promise.resolve()

  constructor(private readonly dir: string) {
    this.index = join(dir, 'durations.json')
  }

  private thumbPath(key: string): string {
    return join(this.dir, `${key}.jpg`)
  }

  private async load(): Promise<void> {
    try {
      const entries = JSON.parse(await readFile(this.index, 'utf8'))
      for (const [key, value] of Object.entries(entries)) {
        if (isClipKey(key) && typeof value === 'number' && Number.isFinite(value) && value >= 0) {
          this.durations.set(key, value)
        }
      }
    } catch {
      // A missing or unreadable cache can be rebuilt from visible tiles.
    }
  }

  async lookup(key: string): Promise<LibraryThumb | null> {
    if (!isClipKey(key)) return null
    await (this.loading ??= this.load())
    const duration = this.durations.get(key)
    if (duration === undefined) return this.migrate(key)
    const path = this.thumbPath(key)
    const file = await lstat(path).catch(() => null)
    if (!file?.isFile() || !file.size) return null
    const now = new Date()
    void utimes(path, now, now).catch(() => {})
    return describe(key, duration)
  }

  private async migrate(key: string): Promise<LibraryThumb | null> {
    const path = join(this.dir, `${key}.json`)
    try {
      const old = JSON.parse(await readFile(path, 'utf8'))
      const prefix = 'data:image/jpeg;base64,'
      if (typeof old?.image !== 'string' || !old.image.startsWith(prefix)) return null
      const result = await this.store(key, old.durationSec, Buffer.from(old.image.slice(prefix.length), 'base64'))
      await unlink(path).catch(() => {})
      return result
    } catch {
      return null
    }
  }

  async read(key: string): Promise<Uint8Array | null> {
    if (!isClipKey(key) || !this.durations.has(key)) return null
    const path = this.thumbPath(key)
    try {
      const file = await lstat(path)
      if (!file.isFile() || file.size > MAX_THUMB_BYTES) return null
      return await readFile(path)
    } catch {
      return null
    }
  }

  async store(key: string, durationSec: number, jpeg: Uint8Array): Promise<LibraryThumb> {
    if (!isClipKey(key) || !Number.isFinite(durationSec) || durationSec < 0 || !jpeg.length || jpeg.length > MAX_THUMB_BYTES) {
      throw new Error('Invalid thumbnail')
    }
    await (this.loading ??= this.load())
    const save = this.writes.then(async () => {
      await writeAtomic(this.thumbPath(key), jpeg)
      this.durations.set(key, durationSec)
      if (this.durations.size > MAX_THUMBS + 50) await this.pruneThumbs()
      await writeAtomic(this.index, JSON.stringify(Object.fromEntries(this.durations)))
    })
    this.writes = save.catch(() => {})
    await save
    return describe(key, durationSec)
  }

  private async pruneThumbs(): Promise<void> {
    const names = await readdir(this.dir)
    const keys = names.filter((n) => n.endsWith('.jpg') && isClipKey(n.slice(0, -4))).map((n) => n.slice(0, -4))
    const files = await Promise.all(keys.map(async (key) => {
      const path = this.thumbPath(key)
      return { key, path, time: (await lstat(path).catch(() => null))?.mtimeMs ?? 0 }
    }))
    files.sort((a, b) => b.time - a.time)
    const keep = new Set(files.slice(0, MAX_THUMBS).map((file) => file.key))
    for (const key of this.durations.keys()) {
      if (!keep.has(key)) this.durations.delete(key)
    }
    await Promise.all(files.slice(MAX_THUMBS).map((file) => unlink(file.path).catch(() => {})))
  }
}
