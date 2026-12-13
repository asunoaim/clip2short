/** YouTube Shorts and Instagram Reels both accept vertical videos up to 3 minutes. */
export const SHORT_MAX_DURATION_SEC = 180

export function initialSelection(durationSec: number) {
  return lastSeconds(durationSec, SHORT_MAX_DURATION_SEC)
}

export function lastSeconds(durationSec: number, seconds: number) {
  return clampTrimRange(durationSec - seconds, durationSec, durationSec)
}

/**
 * Formats seconds as MM:SS.ff (or H:MM:SS.ff for >= 1 hour VODs).
 * Tabular-nums friendly, zero jitter during playback.
 */
export function formatTimecode(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  const totalWholeSec = Math.floor(safe)
  const hours = Math.floor(totalWholeSec / 3600)
  const mins = Math.floor((totalWholeSec % 3600) / 60)
  const secs = totalWholeSec % 60
  const hundredths = Math.floor((safe - totalWholeSec) * 100)
  const mm = String(mins).padStart(2, '0')
  const ss = String(secs).padStart(2, '0')
  const ff = String(hundredths).padStart(2, '0')
  return hours > 0 ? `${hours}:${mm}:${ss}.${ff}` : `${mm}:${ss}.${ff}`
}

/**
 * Compact Shorts duration badge format, e.g. "0:47" or "1:20:10" for >= 1 hour.
 */
export function formatCompactDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  const totalSec = Math.round(safe)
  const hours = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }
  return `${mins}:${String(secs).padStart(2, '0')}`
}

/**
 * Middle-truncates filenames so both prefix and distinguishing suffix/extension remain readable.
 */
export function middleTruncateFilename(name: string, maxChars = 42): string {
  const chars = Array.from(name)
  if (chars.length <= maxChars || maxChars < 10) return name
  const dotIdx = name.lastIndexOf('.')
  const extLen = dotIdx > 0 && name.length - dotIdx <= 6 ? name.length - dotIdx : 0
  const tailLen = Math.max(10, Math.min(Math.floor(maxChars * 0.38), extLen + 10))
  const headLen = Math.max(4, maxChars - tailLen - 1)
  return `${chars.slice(0, headLen).join('')}…${chars.slice(chars.length - tailLen).join('')}`
}

/**
 * Formats byte counts cleanly for export toast metadata (MB or GB).
 */
export function formatFileSize(bytes: number): string {
  const safe = Number.isFinite(bytes) ? Math.max(0, bytes) : 0
  const mb = safe / (1024 * 1024)
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} GB`
  }
  return `${mb.toFixed(1)} MB`
}

export function clampTrimRange(
  startSec: number,
  endSec: number,
  durationSec: number,
  minLengthSec = 0.5
): { startSec: number; endSec: number } {
  const safeDuration = Math.max(minLengthSec, durationSec)
  const clampedStart = Math.max(0, Math.min(startSec, safeDuration - minLengthSec))
  const clampedEnd = Math.max(clampedStart + minLengthSec, Math.min(endSec, safeDuration))
  return { startSec: clampedStart, endSec: clampedEnd }
}
