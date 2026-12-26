import type { TrimRange } from './types'
import { clamp } from './layout'
import { formatHms, SHORT_MAX_DURATION_SEC } from './timecode'

interface TimelineView {
  start: number
  span: number
}

export function timelineView(duration: number, start: number, span: number): TimelineView {
  const width = Math.min(duration, Math.max(0.5, span))
  return { start: clamp(start, 0, duration - width), span: width }
}

export function zoomAt(view: TimelineView, duration: number, ratio: number, factor: number) {
  const span = clamp(view.span * factor, Math.min(0.5, duration), duration)
  return timelineView(duration, view.start + (view.span - span) * ratio, span)
}

export function position(view: TimelineView, sec: number) {
  return (sec - view.start) / view.span
}

export function rulerTicks(view: TimelineView, width: number) {
  const spacing = view.span * 108 / Math.max(108, width)
  const step = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600]
    .find((s) => s >= spacing) ?? Math.ceil(spacing / 3600) * 3600
  const ticks: number[] = []
  for (let i = Math.ceil(view.start / step); i * step <= view.start + view.span; i++) {
    ticks.push(i * step)
  }
  return ticks
}

export function compactTime(seconds: number) {
  const tenths = Math.round(seconds * 10)
  return `${formatHms(Math.floor(tenths / 10), false)}.${tenths % 10}`
}

export function timelineLength(seconds: number) {
  const roundsToLimit = Math.round(seconds * 10) === SHORT_MAX_DURATION_SEC * 10
  const atLimit = Math.round(seconds * 1000) === SHORT_MAX_DURATION_SEC * 1000
  return roundsToLimit && !atLimit ? trimTime(seconds) : compactTime(seconds)
}

export function trimTime(seconds: number) {
  const ms = Math.round(seconds * 1000)
  return `${formatHms(Math.floor(ms / 1000), false)}.${String(ms % 1000).padStart(3, '0')}`
}

export function parseTrimTime(text: string): number | null {
  const value = text.trim()
  if (!/^(?:\d+:)?(?:\d+:)?\d+(?:\.\d{1,3})?$/.test(value)) return null
  const parts = value.split(':').map(Number)
  if (parts.slice(1).some((n) => n >= 60)) return null
  const seconds = parts.reduce((total, n) => total * 60 + n, 0)
  return Number.isFinite(seconds) ? seconds : null
}

export type Edge = 'start' | 'end'

export function stepFrame(seconds: number, frames: number, fps: number) {
  const rate = Number.isFinite(fps) && fps > 0 ? fps : 30
  // Seek times can come back from the player rounded to microseconds.
  return (Math.round(seconds * rate) + frames) / rate
}

export function trimError(time: number | null, edge: Edge, trim: TrimRange, duration: number) {
  if (time === null) return 'Enter seconds or a time like 1:02.500.'
  if (time < 0 || time > duration) return 'Choose a time from 0 to ' + trimTime(duration) + '.'
  if (moveEdge(trim, edge, time, duration)[edge === 'start' ? 'startSec' : 'endSec'] !== time) {
    return duration < 0.5 ? 'This recording is too short to trim.' : 'Leave at least 0.5 seconds between Start and End.'
  }
  return null
}

export function moveEdge(trim: TrimRange, edge: Edge, time: number, duration: number) {
  const minimum = Math.min(0.5, duration)
  const { startSec, endSec } = trim
  return edge === 'start'
    ? { startSec: clamp(time, 0, endSec - minimum), endSec }
    : { startSec, endSec: clamp(time, startSec + minimum, duration) }
}

// Each output bar covers its own interval in the original recording.
export function visiblePeaks(peaks: number[], duration: number, view: TimelineView, bars: number) {
  const scale = peaks.length / duration
  const first = view.start * scale
  const stride = view.span * scale / bars
  return Array.from({ length: bars }, (_, i) => {
    const end = Math.min(peaks.length, Math.ceil(first + (i + 1) * stride))
    let max = 0
    for (let j = Math.floor(first + i * stride); j < end; j++) max = Math.max(max, peaks[j])
    return max
  })
}
