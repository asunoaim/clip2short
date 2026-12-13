import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { SavedPreset } from '@shared/types'

export class PresetsStore {
  private readonly filePath: string

  constructor(userDataDir: string) {
    this.filePath = join(userDataDir, 'presets.json')
  }

  list(): SavedPreset[] {
    if (!existsSync(this.filePath)) return []
    try {
      const raw = readFileSync(this.filePath, 'utf8')
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? (parsed as SavedPreset[]) : []
    } catch {
      return []
    }
  }

  save(preset: SavedPreset): SavedPreset[] {
    const all = this.list().filter((item) => item.id !== preset.id)
    const updated = [preset, ...all].slice(0, 32)
    this.writeAll(updated)
    return updated
  }

  remove(id: string): SavedPreset[] {
    const updated = this.list().filter((item) => item.id !== id)
    this.writeAll(updated)
    return updated
  }

  private writeAll(presets: SavedPreset[]): void {
    const dir = dirname(this.filePath)
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    const tmp = `${this.filePath}.tmp`
    writeFileSync(tmp, JSON.stringify(presets, null, 2), 'utf8')
    renameSync(tmp, this.filePath)
  }
}
