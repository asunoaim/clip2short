import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { isTransientRenameError } from '@shared/proxy-cache'

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function safeUnlink(filePath: string): void {
  try {
    unlinkSync(filePath)
  } catch {
    // Best-effort cleanup
  }
}

export function writeAtomicSync(filePath: string, data: string | Uint8Array): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp`
  // Flush first, or a power cut can leave an empty file under the final name.
  writeFileSync(tmp, data, { flush: true })
  renameSync(tmp, filePath)
}

export async function writeAtomic(filePath: string, data: string | Uint8Array): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp`
  await writeFile(tmp, data, { flush: true })
  await rename(tmp, filePath)
}

export async function renameWithRetry(
  src: string,
  dst: string,
  maxAttempts = 8,
  baseDelayMs = 150
): Promise<void> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await rename(src, dst)
      return
    } catch (err) {
      if (isTransientRenameError(err) && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, baseDelayMs * attempt))
        continue
      }
      throw err
    }
  }
}

export function exeName(name: string): string {
  return process.platform === 'win32' ? `${name}.exe` : name
}

export function candidateVendorDirs(subpath: string[], resourcesPath?: string): string[] {
  const dirs: string[] = []
  if (resourcesPath) dirs.push(join(resourcesPath, ...subpath))
  dirs.push(resolve(process.cwd(), 'vendor', ...subpath))
  dirs.push(resolve(__dirname, '..', '..', 'vendor', ...subpath))
  return dirs
}

export function findBundledBinary(
  subpath: string[],
  name: string,
  resourcesPath?: string
): string | null {
  const exe = exeName(name)
  for (const dir of candidateVendorDirs(subpath, resourcesPath)) {
    const full = join(dir, exe)
    if (existsSync(full)) return full
  }
  return null
}

export function estimateEtaSec(startedAt: number, ratio: number, minRatio = 0.03): number | null {
  if (ratio <= minRatio) return null
  return Math.max(0, Math.round(((Date.now() - startedAt) / 1000 / ratio) * (1 - ratio)))
}
