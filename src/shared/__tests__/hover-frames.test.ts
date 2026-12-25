import { describe, expect, it } from 'vitest'
import { HOVER_COLUMNS, buildHoverSheetArgs, hoverSheet, hoverTile } from '../hover-frames'

describe('timeline hover frames', () => {
  it('takes more pictures per second from short recordings', () => {
    expect(hoverSheet(10)).toEqual({ rate: 10, rows: 10, keyframesOnly: false })
    expect(hoverSheet(60)).toEqual({ rate: 4, rows: 24, keyframesOnly: false })
    expect(hoverSheet(90)).toEqual({ rate: 2, rows: 18, keyframesOnly: true })
  })

  it('never makes a sheet larger than 240 pictures', () => {
    for (const duration of [0, 0.4, 24.01, 59.99, 120.3, 3600, 6 * 3600]) {
      const { rows } = hoverSheet(duration)
      expect(rows).toBeGreaterThanOrEqual(1)
      expect(rows).toBeLessThanOrEqual(24)
    }
  })

  it('finds the picture covering a time and stays inside the sheet', () => {
    const sheet = hoverSheet(120)
    expect(hoverTile(sheet, 0)).toBe(0)
    expect(hoverTile(sheet, 10.2)).toBe(20)
    expect(hoverTile(sheet, 10.45)).toBe(20)
    expect(hoverTile(sheet, 10.55)).toBe(21)
    expect(hoverTile(sheet, 120)).toBe(sheet.rows * HOVER_COLUMNS - 1)
    expect(hoverTile(sheet, -1)).toBe(0)
  })

  it('reads keyframes only for long recordings', () => {
    expect(buildHoverSheetArgs('in.mp4', 'out.jpg', 30)).not.toContain('nokey')
    const long = buildHoverSheetArgs('in.mp4', 'out.jpg', 3600)
    expect(long.indexOf('-skip_frame')).toBeLessThan(long.indexOf('-i'))
    expect(long[long.indexOf('-vf') + 1]).toContain('tile=10x24')
  })
})
