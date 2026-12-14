import type { PauseEdit, PauseScan, SpeechRange, TrimRange } from './types'

// Each cut falls on a whole frame at 30, 60 and 120 fps and a whole sample at 48 kHz.
export const CUT_RATE = 30

/** The bundled detector reports hundredths of a second on stdout. Ignore diagnostic lines in seconds. */
export function parseSpeechSegments(output: string): SpeechRange[] {
  const ranges: SpeechRange[] = []
  for (const match of output.matchAll(/^Speech segment \d+: start = ([\d.]+), end = ([\d.]+)/gm)) {
    const startSec = Number(match[1]) / 100
    const endSec = Number(match[2]) / 100
    if (startSec >= 0 && endSec > startSec) ranges.push({ startSec, endSec })
  }
  return ranges
}

/** Detector times are relative to the selection. Only remove whole frames between spoken lines. */
export function pauseCuts(
  trim: SpeechRange,
  speech: SpeechRange[],
  paddingSec: number
): SpeechRange[] {
  const cuts: SpeechRange[] = []
  let previousEnd = 0
  for (const range of speech) {
    if (range.startSec >= trim.endSec - trim.startSec) break
    const start = Math.ceil((previousEnd + paddingSec) * CUT_RATE - 1e-8)
    const end = Math.floor((range.startSec - paddingSec) * CUT_RATE + 1e-8)
    if (previousEnd > 0 && end > start) {
      cuts.push({
        startSec: trim.startSec + start / CUT_RATE,
        endSec: trim.startSec + end / CUT_RATE
      })
    }
    previousEnd = Math.max(previousEnd, range.endSec)
  }
  return cuts
}

/** Return undefined when the selection includes audio outside this scan. */
export function speechInSelection(scan: PauseScan, trim: SpeechRange): SpeechRange[] | undefined {
  if (trim.startSec < scan.startSec || trim.endSec > scan.endSec) return undefined
  const offset = trim.startSec - scan.startSec
  const duration = trim.endSec - trim.startSec
  return scan.speech.flatMap((range) => {
    const startSec = Math.max(0, range.startSec - offset)
    const endSec = Math.min(duration, range.endSec - offset)
    return endSec > startSec ? [{ startSec, endSec }] : []
  })
}

export function overlapsPause(a: SpeechRange, b: SpeechRange): boolean {
  return a.startSec < b.endSec && b.startSec < a.endSec
}

export function restorePause(edit: PauseEdit, cut: SpeechRange): PauseEdit | undefined {
  const cuts = edit.cuts.filter((item) => item !== cut)
  if (!cuts.length) return undefined
  return { ...edit, cuts, restored: [...(edit.restored ?? []), cut] }
}

export function joinPreview(trim: TrimRange, cut: SpeechRange): TrimRange {
  return {
    startSec: Math.max(trim.startSec, cut.startSec - 1.5),
    endSec: Math.min(trim.endSec, cut.endSec + 1.5),
    pauses: { audioIndex: 0, paddingSec: 0, cuts: [cut] }
  }
}

export function validPauseEdit(edit: PauseEdit, trim: SpeechRange): boolean {
  if (
    !Number.isInteger(edit.audioIndex) ||
    edit.audioIndex < 0 ||
    !Number.isFinite(edit.paddingSec) ||
    edit.paddingSec < 0 ||
    edit.paddingSec > 2 ||
    !Array.isArray(edit.cuts) ||
    !edit.cuts.length
  )
    return false
  let last = trim.startSec
  for (const cut of edit.cuts) {
    if (!cut || !(cut.startSec > last && cut.endSec > cut.startSec && cut.endSec < trim.endSec))
      return false
    for (const time of [cut.startSec, cut.endSec]) {
      const frame = (time - trim.startSec) * CUT_RATE
      if (!Number.isFinite(time) || Math.abs(frame - Math.round(frame)) > 1e-6) return false
    }
    last = cut.endSec
  }
  return true
}

export function insideCut(cuts: SpeechRange[], word: SpeechRange): boolean {
  return cuts.some((cut) => word.startSec >= cut.startSec && word.endSec <= cut.endSec)
}

export function removedSeconds(cuts: SpeechRange[]): number {
  return cuts.reduce((sum, cut) => sum + (cut.endSec - cut.startSec), 0)
}

export function outputDuration(trim: TrimRange): number {
  return trim.endSec - trim.startSec - removedSeconds(trim.pauses?.cuts ?? [])
}

export function sourceTime(trim: TrimRange, elapsed: number): number {
  let time = trim.startSec + elapsed
  for (const cut of trim.pauses?.cuts ?? []) {
    if (time + 1e-8 < cut.startSec) break
    time += cut.endSec - cut.startSec
  }
  return time
}

export function skipPause(trim: TrimRange, time: number, backwardStep = 0): number {
  const cut = trim.pauses?.cuts.find((c) => time >= c.startSec - 1e-6 && time < c.endSec - 1e-6)
  if (!cut) return time
  return backwardStep ? Math.max(trim.startSec, cut.startSec - backwardStep) : cut.endSec
}

/** Keep complete cuts inside a changed selection, rounding inward to the new frame grid. */
export function retrim(previous: TrimRange, next: SpeechRange): TrimRange {
  const { startSec, endSec } = next
  const edit = previous.pauses
  if (!edit) return { startSec, endSec }
  if (previous.startSec === startSec && previous.endSec === endSec) return previous
  const cuts = edit.cuts
    .filter((cut) => cut.startSec > startSec && cut.endSec < endSec)
    .map((cut) => ({
      startSec: startSec + Math.ceil((cut.startSec - startSec) * CUT_RATE - 1e-8) / CUT_RATE,
      endSec: startSec + Math.floor((cut.endSec - startSec) * CUT_RATE + 1e-8) / CUT_RATE
    }))
    .filter((cut) => cut.endSec > cut.startSec)
  return cuts.length ? { startSec, endSec, pauses: { ...edit, cuts } } : { startSec, endSec }
}
