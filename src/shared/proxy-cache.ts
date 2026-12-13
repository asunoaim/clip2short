export const PROXY_CACHE_MAX_BYTES = 2 * 1024 * 1024 * 1024 // 2 GB
export const STALE_PART_AGE_MS = 30 * 60 * 1000 // 30 minutes

export interface CachedFileEntry {
  path: string
  sizeBytes: number
  mtimeMs: number
  isPartFile?: boolean
}

/**
 * Selects oldest non-protected cache files to evict so total cache size stays
 * within `maxBytes`, plus any stale `.part.` files older than `stalePartAgeMs`.
 */
export function selectProxyFilesToEvict(
  entries: CachedFileEntry[],
  maxBytes: number,
  protectPaths: Set<string>,
  nowMs = Date.now(),
  stalePartAgeMs = STALE_PART_AGE_MS
): string[] {
  const normalizedProtected = new Set(Array.from(protectPaths, (p) => p.toLowerCase()))
  const toEvict: string[] = []
  const kept: CachedFileEntry[] = []

  for (const entry of entries) {
    const isProtected = normalizedProtected.has(entry.path.toLowerCase())
    if (!isProtected && entry.isPartFile && nowMs - entry.mtimeMs >= stalePartAgeMs) {
      toEvict.push(entry.path)
    } else {
      kept.push(entry)
    }
  }

  let totalBytes = kept.reduce((sum, e) => sum + Math.max(0, e.sizeBytes), 0)
  if (totalBytes <= maxBytes) {
    return toEvict
  }

  // Sort oldest-accessed first (LRU via mtimeMs); never evict protected or fresh in-flight .part files
  const evictable = kept
    .filter((e) => !normalizedProtected.has(e.path.toLowerCase()) && !e.isPartFile)
    .sort((a, b) => a.mtimeMs - b.mtimeMs)

  for (const candidate of evictable) {
    if (totalBytes <= maxBytes) break
    toEvict.push(candidate.path)
    totalBytes -= Math.max(0, candidate.sizeBytes)
  }

  return toEvict
}

/**
 * Identifies transient Windows filesystem lock errors (antivirus/Explorer thumbnailer)
 * that warrant a brief retry when renaming `.part.mp4` into its final destination.
 */
export function isTransientRenameError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const code = (err as { code?: unknown }).code
  return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES'
}
