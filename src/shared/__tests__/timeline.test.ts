import { describe, expect, it } from 'vitest'
import { compactTime, timelineLength, moveEdge, parseTrimTime, position, rulerTicks, stepFrame, trimError, timelineView, trimTime, visiblePeaks, zoomAt } from '../timeline'

describe('timeline navigation', () => {
  it('rounds display times without changing exact trim text', () => {
    expect(compactTime(22.35)).toBe('0:22.4')
    expect(trimTime(22.35)).toBe('0:22.350')
    expect(compactTime(59.96)).toBe('1:00.0')
    expect(compactTime(3599.96)).toBe('1:00:00.0')
  })

  it('keeps finished lengths on the correct side of the warning', () => {
    expect(timelineLength(179.999)).toBe('2:59.999')
    expect(timelineLength(180)).toBe('3:00.0')
    expect(timelineLength(180.001)).toBe('3:00.001')
    expect(timelineLength(180.08)).toBe('3:00.1')
  })

  const hour = timelineView(3600, 0, 3600)

  it('keeps the time under the pointer fixed and bounds panning at both ends', () => {
    const view = zoomAt(hour, 3600, 0.75, 0.1)
    expect(position(view, 2700)).toBeCloseTo(0.75)
    expect(timelineView(3600, -200, 30).start).toBe(0)
    expect(timelineView(3600, 3590, 30).start).toBe(3570)
    expect(zoomAt(view, 3600, 0.25, 100)).toEqual(hour)
    expect(zoomAt(hour, 3600, 1, 0.00001)).toEqual({ start: 3599.5, span: 0.5 })
  })

  it('maps the waveform, time marks and cut boundaries to the same visible seconds', () => {
    const view = timelineView(3600, 3590, 10)
    const peaks = Array(3600).fill(0)
    peaks[3592] = 0.8
    peaks[3599] = 1
    expect(visiblePeaks(peaks, 3600, view, 5)).toEqual([0, 0.8, 0, 0, 1])
    expect(position(view, 3592)).toBe(0.2)
    expect(rulerTicks(view, 1080)).toContain(3592)
    expect(position(view, 3600)).toBe(1)
    expect(visiblePeaks(peaks, 3600, hour, 10).at(-1)).toBe(1)
  })

  it.each([30, 60])('moves either edge by one source frame at %i fps', (fps) => {
    const full = { startSec: 0, endSec: 3600 }
    const start = moveEdge(full, 'start', 1 / fps, 3600)
    const end = moveEdge(start, 'end', 3600 - 1 / fps, 3600)
    expect(end.startSec * fps).toBeCloseTo(1)
    expect((3600 - end.endSec) * fps).toBeCloseTo(1)
    expect(moveEdge(end, 'start', 3600, 3600).endSec).toBe(end.endSec)
    expect(moveEdge(start, 'start', -1, 3600)).toEqual(full)
    expect(moveEdge(end, 'end', 3601, 3600)).toEqual(start)
  })

  it.each([30, 60, 120, 240, 60000 / 1001])('steps at the recording rate despite rounded seeks at %s fps', (rate) => {
    let time = 0
    for (let i = 0; i < 10; i++) time = stepFrame(Number(time.toFixed(6)), 1, rate)
    expect(time).toBeCloseTo(10 / rate, 9)
    expect(stepFrame(time, -1, rate)).toBeCloseTo(9 / rate, 9)
  })

  it('explains invalid, out-of-bounds and reversed times before committing', () => {
    const trim = { startSec: 1, endSec: 3 }
    expect(trimError(null, 'start', trim, 4)).toContain('1:02.500')
    expect(trimError(5, 'end', trim, 4)).toContain('0:04.000')
    expect(trimError(3, 'start', trim, 4)).toContain('0.5')
    expect(trimError(0.9, 'end', trim, 4)).toContain('0.5')
    expect(trimError(2.5, 'start', trim, 4)).toBeNull()
  })

  it('accepts seconds and clock times and rejects malformed fields', () => {
    expect(parseTrimTime('3599.983')).toBe(3599.983)
    expect(parseTrimTime('59:59.983')).toBe(3599.983)
    expect(parseTrimTime(trimTime(3600.017))).toBe(3600.017)
    for (const bad of ['', '-1', '00:60', '1:60:01', '00:01.1234', '1e3']) {
      expect(parseTrimTime(bad)).toBeNull()
    }
  })
})
