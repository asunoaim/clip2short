import { createHash } from 'node:crypto'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SavedPreset } from '@shared/types'
import { writeAtomicSync } from './fs-utils'

type Loaded = { state: 'ok' | 'missing'; presets: SavedPreset[] } | { state: 'damaged'; bytes: Buffer }

function isPreset(value: unknown): value is SavedPreset {
  const preset = value as SavedPreset | null
  return typeof preset?.id === 'string' && typeof preset.name === 'string' &&
    typeof preset.layout === 'object' && preset.layout !== null &&
    typeof preset.captionStyle === 'object' && preset.captionStyle !== null
}

export class PresetsStore {
  private readonly filePath: string
  private readonly backupPath: string

  constructor(userDataDir: string) {
    this.filePath = join(userDataDir, 'presets.json')
    this.backupPath = `${this.filePath}.bak`
  }

  private load(path: string): Loaded {
    let bytes: Buffer
    try {
      bytes = readFileSync(path)
    } catch (err) {
      // A locked file still holds presets, so only a missing one counts as empty.
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { state: 'missing', presets: [] }
      throw err
    }
    try {
      const parsed: unknown = JSON.parse(bytes.toString('utf8'))
      if (Array.isArray(parsed) && parsed.every(isPreset)) return { state: 'ok', presets: parsed }
    } catch {
      // Reported as damaged below
    }
    return { state: 'damaged', bytes }
  }

  /** The saved presets, or the previous copy when the main file can't be parsed. */
  list(): SavedPreset[] {
    const current = this.load(this.filePath)
    if (current.state !== 'damaged') return current.presets
    const backup = this.load(this.backupPath)
    return backup.state === 'damaged' ? [] : backup.presets
  }

  private write(presets: SavedPreset[]): SavedPreset[] {
    const current = this.load(this.filePath)
    if (current.state === 'damaged') {
      const digest = createHash('sha256').update(current.bytes).digest('hex').slice(0, 16)
      writeFileSync(`${this.filePath}.${digest}.damaged`, current.bytes)
    } else if (current.state === 'ok') {
      copyFileSync(this.filePath, this.backupPath)
    }
    writeAtomicSync(this.filePath, JSON.stringify(presets, null, 2))
    return presets
  }

  save(preset: SavedPreset): SavedPreset[] {
    return this.write([preset, ...this.list().filter((item) => item.id !== preset.id)])
  }

  remove(id: string): SavedPreset[] {
    return this.write(this.list().filter((item) => item.id !== id))
  }
}
