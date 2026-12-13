export type ByteRangeResult =
  | { kind: 'full' }
  | { kind: 'partial'; start: number; end: number }
  | { kind: 'unsatisfiable' }

/**
 * Parses a single HTTP `Range: bytes=...` header for a file of `fileSize` bytes.
 * Supports `bytes=START-`, `bytes=START-END`, and suffix ranges `bytes=-N`.
 * Multiple ranges and malformed headers are reported as unsatisfiable (HTTP 416).
 */
export function parseByteRange(rangeHeader: string | null | undefined, fileSize: number): ByteRangeResult {
  if (!rangeHeader) return { kind: 'full' }
  if (fileSize <= 0) return { kind: 'unsatisfiable' }

  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
  if (!match || (!match[1] && !match[2])) return { kind: 'unsatisfiable' }

  let start: number
  let end: number
  if (!match[1]) {
    const suffixLen = Number(match[2])
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return { kind: 'unsatisfiable' }
    start = Math.max(0, fileSize - suffixLen)
    end = fileSize - 1
  } else {
    start = Number(match[1])
    end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= fileSize || start > end) {
    return { kind: 'unsatisfiable' }
  }
  return { kind: 'partial', start, end }
}
