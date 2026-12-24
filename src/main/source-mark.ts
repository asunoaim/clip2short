import { createHash } from 'node:crypto'
import { open, stat } from 'node:fs/promises'
import type { SourceMark } from '@shared/types'

const BLOCK = 64 * 1024

/** Hashes the middle and end of the first `size` bytes. A capture tool rewrites the start when it stops. */
async function sampleSource(path: string, size: number): Promise<string> {
  const hash = createHash('sha256')
  const file = await open(path, 'r')
  try {
    for (const end of [Math.ceil(size / 2), size]) {
      const start = Math.max(0, end - BLOCK)
      const { buffer, bytesRead } = await file.read(Buffer.alloc(end - start), 0, end - start, start)
      hash.update(buffer.subarray(0, bytesRead))
    }
  } finally {
    await file.close()
  }
  return hash.digest('hex')
}

export async function markSource(path: string, sizeBytes: number, mtimeMs: number): Promise<SourceMark> {
  return { sizeBytes, mtimeMs, sample: await sampleSource(path, sizeBytes) }
}

/** Throws when another file has taken the recording's place. A recording that only grew still matches. */
export async function assertSameSource(path: string, mark: SourceMark | undefined): Promise<void> {
  if (!mark) return
  const now = await stat(path)
  if (now.size === mark.sizeBytes && now.mtimeMs === mark.mtimeMs) return
  if (now.size >= mark.sizeBytes && (await sampleSource(path, mark.sizeBytes)) === mark.sample) return
  throw new Error('SOURCE_CHANGED: The recording changed after it was opened.')
}
