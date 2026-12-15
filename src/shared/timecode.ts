import { clamp } from './layout'

export const SHORT_MAX_DURATION_SEC = 180

export const initialSelection = (durationSec: number) =>
  clampTrimRange(durationSec - SHORT_MAX_DURATION_SEC, durationSec, durationSec)

const pad2 = (n: number) => String(n).padStart(2, '0')

export function formatHms(totalSec: number, padMinutes = true): string {
  const hours = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  return hours > 0
    ? `${hours}:${pad2(mins)}:${pad2(secs)}`
    : `${padMinutes ? pad2(mins) : mins}:${pad2(secs)}`
}

export function formatTimecode(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  const whole = Math.floor(safe)
  return `${formatHms(whole, true)}.${pad2(Math.floor((safe - whole) * 100))}`
}

export function formatCompactDuration(seconds: number): string {
  return formatHms(Math.round(Number.isFinite(seconds) ? Math.max(0, seconds) : 0), false)
}

/** Keep fractions when rounding would hide a short clip or put it on the wrong side of 3:00. */
export function formatShortDuration(seconds: number): string {
  const ms = Math.round(seconds * 1000)
  if (ms > 0 && (ms < 1000 || Math.round(seconds) === SHORT_MAX_DURATION_SEC) && ms % 1000) {
    const fraction = String(ms % 1000).padStart(3, '0').replace(/0+$/, '')
    return `${formatHms(Math.floor(ms / 1000), false)}.${fraction}`
  }
  return formatCompactDuration(seconds)
}

export function middleTruncateFilename(name: string, maxChars = 42): string {
  const chars = Array.from(name)
  if (chars.length <= maxChars || maxChars < 10) return name
  const dotIdx = name.lastIndexOf('.')
  const extLen = dotIdx > 0 && name.length - dotIdx <= 6 ? name.length - dotIdx : 0
  const tailLen = clamp(extLen + 10, 10, Math.floor(maxChars * 0.38))
  const headLen = Math.max(4, maxChars - tailLen - 1)
  return `${chars.slice(0, headLen).join('')}…${chars.slice(chars.length - tailLen).join('')}`
}

export function formatFileSize(bytes: number, { approximate = false } = {}): string {
  const mb = (Number.isFinite(bytes) ? Math.max(0, bytes) : 0) / (1024 * 1024)
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`
  return `${mb.toFixed(approximate && mb >= 10 ? 0 : 1)} MB`
}

export function clampTrimRange(startSec: number, endSec: number, durationSec: number, minLengthSec = 0.5) {
  const safeDuration = Math.max(minLengthSec, durationSec)
  const clampedStart = clamp(startSec, 0, safeDuration - minLengthSec)
  return { startSec: clampedStart, endSec: clamp(endSec, clampedStart + minLengthSec, safeDuration) }
}
