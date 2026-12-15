import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SavedPreset } from '@shared/types'
import { writeAtomicSync } from './fs-utils'

export class PresetsStore {
  private readonly filePath: string

  constructor(userDataDir: string) {
    this.filePath = join(userDataDir, 'presets.json')
  }

  list(): SavedPreset[] {
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8'))
      return Array.isArray(parsed) ? (parsed as SavedPreset[]) : []
    } catch {
      return []
    }
  }

  save(preset: SavedPreset): SavedPreset[] {
    const updated = [preset, ...this.list().filter((item) => item.id !== preset.id)].slice(0, 32)
    writeAtomicSync(this.filePath, JSON.stringify(updated, null, 2))
    return updated
  }

  remove(id: string): SavedPreset[] {
    const updated = this.list().filter((item) => item.id !== id)
    writeAtomicSync(this.filePath, JSON.stringify(updated, null, 2))
    return updated
  }
}
