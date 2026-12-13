import { constants } from 'node:fs'
import { copyFile, link, stat } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'

export function shortSuffix(name?: string): string {
  const clean = name?.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 60).replace(/[. ]+$/, '')
  if (!clean) return '_short'
  return /^Short \d+(?: copy(?: \d+)?)?$/.test(clean) ? '_' + clean : '_short_' + clean
}

export function* outputCandidates(source: string, dir: string, name?: string) {
  const stem = basename(source, extname(source)) + shortSuffix(name)
  yield join(dir, stem + '.mp4')
  for (let i = 2; ; i++) yield join(dir, stem + '_' + i + '.mp4')
}

async function exists(path: string) {
  try {
    await stat(path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

// A preview reserves nothing on disk. The encoder checks again when the job starts.
export async function planOutputs(source: string, folder: string | undefined, names: (string | undefined)[]) {
  const dir = folder?.trim() || dirname(source)
  if (!(await stat(dir)).isDirectory()) throw new Error('Export folder unavailable')
  const planned = new Set<string>()
  const files: string[] = []
  for (const name of names) {
    for (const path of outputCandidates(source, dir, name)) {
      if (planned.has(path.toLowerCase()) || await exists(path) || await exists(path + '.part.mp4')) continue
      planned.add(path.toLowerCase())
      files.push(basename(path))
      break
    }
  }
  return { dir, files }
}

// The file may have appeared while the encoder ran. Both operations refuse to replace it.
export async function publishShort(part: string, output: string): Promise<void> {
  try {
    await link(part, output)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw error
    // Removable drives may lack hard link support.
    await copyFile(part, output, constants.COPYFILE_EXCL)
  }
}
