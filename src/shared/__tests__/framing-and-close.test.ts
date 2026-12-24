import { describe, expect, it } from 'vitest'
import { getDefaultLayout } from '../layout'
import {
  MAX_REMEMBERED_RESOLUTIONS,
  getResolutionKey,
  parseFramingStore,
  recallFraming,
  rememberFraming,
  sanitizeStoredLayout
} from '../framing-memory'
import {
  getCloseConfirmationCopy,
  isCloseGuardActive,
  sanitizeCloseGuardState
} from '../close-guard'
import { initialSelection, formatShortDuration, SHORT_MAX_DURATION_SEC, formatCompactDuration } from '../timecode'

describe('Shorts length limit', () => {
  it('keeps the entire recording up to three minutes', () => {
    expect(SHORT_MAX_DURATION_SEC).toBe(180)
    expect(formatCompactDuration(SHORT_MAX_DURATION_SEC)).toBe('3:00')
    expect(initialSelection(90)).toEqual({ startSec: 0, endSec: 90 })
    expect(initialSelection(180)).toEqual({ startSec: 0, endSec: 180 })
    expect(initialSelection(240)).toEqual({ startSec: 60, endSec: 240 })
  })

  it('keeps the fraction when rounding would hide a short duration or an overrun', () => {
    expect(initialSelection(204.25)).toEqual({ startSec: 24.25, endSec: 204.25 })
    expect(formatShortDuration(0.5)).toBe('0:00.5')
    expect(formatShortDuration(12)).toBe('0:12')
    expect(formatShortDuration(179.96)).toBe('2:59.96')
    expect(formatShortDuration(180)).toBe('3:00')
    expect(formatShortDuration(180.001)).toBe('3:00.001')
    expect(formatShortDuration(180.2)).toBe('3:00.2')
    expect(formatShortDuration(191.99)).toBe('3:12')
  })
})

describe('framing memory', () => {
  const custom = {
    ...getDefaultLayout('pip', 2560, 1440),
    facecamRect: { x: 0.71, y: 0.04, w: 0.25, h: 0.25 },
    gameplayRect: { x: 0.3, y: 0, w: 0.35, h: 1 },
    pipPosition: 'bottom-left' as const,
    pipScale: 0.5
  }

  it('remembers a layout per resolution and survives a JSON round trip', () => {
    const key = getResolutionKey(2560, 1440)
    expect(key).toBe('2560x1440')
    const store = rememberFraming({}, key, custom)
    const reloaded = parseFramingStore(JSON.stringify(store))
    expect(recallFraming(reloaded, key)).toEqual(custom)
    expect(recallFraming(reloaded, '1920x1080')).toBeNull()
  })

  it('ignores corrupt storage instead of failing the import', () => {
    expect(parseFramingStore(null)).toEqual({})
    expect(parseFramingStore('{not json')).toEqual({})
    expect(parseFramingStore('[1,2,3]')).toEqual({})
    const mixed = parseFramingStore(
      JSON.stringify({
        '1920x1080': { layout: custom, updatedAt: '2026-01-01T00:00:00.000Z' },
        'not-a-key': { layout: custom },
        '1280x720': { layout: { ...custom, mode: 'weird' } },
        '3440x1440': { layout: { ...custom, gameplayRect: { x: 0.9, y: 0, w: 0.5, h: 1 } } }
      })
    )
    expect(Object.keys(mixed)).toEqual(['1920x1080'])
  })

  it('fills fields an older version did not store, and drops out-of-range values', () => {
    const { wideBlurCamY: _drop, ...older } = custom
    const restored = sanitizeStoredLayout({ ...older, blurStrength: 9000, splitRatio: 'x' })
    expect(restored).not.toBeNull()
    const defaults = getDefaultLayout('pip')
    expect(restored!.wideBlurCamY).toBe(defaults.wideBlurCamY)
    expect(restored!.blurStrength).toBe(defaults.blurStrength)
    expect(restored!.splitRatio).toBe(defaults.splitRatio)
    expect(restored!.facecamRect).toEqual(custom.facecamRect)
  })

  it('keeps only the most recently used resolutions', () => {
    let store = {}
    for (let i = 0; i < MAX_REMEMBERED_RESOLUTIONS + 5; i++) {
      store = rememberFraming(store, `${1000 + i}x1000`, custom, new Date(Date.UTC(2026, 0, 1, 0, i)))
    }
    const keys = Object.keys(store)
    expect(keys).toHaveLength(MAX_REMEMBERED_RESOLUTIONS)
    expect(keys).not.toContain('1000x1000')
    expect(keys).toContain(`${1000 + MAX_REMEMBERED_RESOLUTIONS + 4}x1000`)
  })
})

describe('close confirmation', () => {
  it('only asks when edits are unexported or an export is running', () => {
    expect(isCloseGuardActive(sanitizeCloseGuardState(null))).toBe(false)
    expect(isCloseGuardActive(sanitizeCloseGuardState({ hasUnexportedEdits: 'yes' }))).toBe(false)
    expect(isCloseGuardActive(sanitizeCloseGuardState({ hasUnexportedEdits: true }))).toBe(true)
    expect(isCloseGuardActive(sanitizeCloseGuardState({ isExporting: true }))).toBe(true)
  })

  it('holds the window open while a draft save is running', () => {
    expect(isCloseGuardActive(sanitizeCloseGuardState({ isSaving: true }))).toBe(true)
    expect(isCloseGuardActive(sanitizeCloseGuardState({ isSaving: false }))).toBe(false)
  })

  it('words the dialog for the situation', () => {
    const edits = getCloseConfirmationCopy({
      isSaving: false,
      hasUnexportedEdits: true,
      isExporting: false,
      fileName: 'ranked.mkv'
    })
    expect(edits.detail).toContain('“ranked.mkv”')
    expect(edits.cancelLabel).toBe('Keep editing')

    const exporting = getCloseConfirmationCopy({
      isSaving: false,
      hasUnexportedEdits: false,
      isExporting: true,
      fileName: null
    })
    expect(exporting.detail).toMatch(/^Your Short is still exporting\./)
    expect(exporting.detail).not.toContain('edits')
    expect(exporting.confirmLabel).toBe('Stop export and close')
  })
})
