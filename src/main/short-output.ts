import { constants } from 'node:fs'
import { copyFile, link } from 'node:fs/promises'

export function shortSuffix(name?: string): string {
  const clean = name?.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 60).replace(/[. ]+$/, '')
  return clean ? '_short_' + clean : '_short'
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
