import type { LayoutConfig, LayoutMode, NormalizedRect } from './types'
import { getDefaultLayout } from './layout'
import { sanitizeHudCutouts } from './hud'

/**
 * Remembers the last layout (crop boxes, mode, sliders) the user committed for each source
 * resolution, so the next clip recorded with the same setup opens already framed.
 */

export interface RememberedFraming {
  layout: LayoutConfig
  updatedAt: string
}

export type FramingStore = Record<string, RememberedFraming>

/** Enough for every capture setup a streamer realistically uses; oldest entries drop first. */
export const MAX_REMEMBERED_RESOLUTIONS = 24

const LAYOUT_MODES = new Set<LayoutMode>(['split', 'pip', 'wide-blur', 'blur', 'full'])
const PIP_POSITIONS = new Set<LayoutConfig['pipPosition']>([
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right'
])

export function getResolutionKey(width: number, height: number): string {
  return `${Math.round(width)}x${Math.round(height)}`
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function sanitizeRect(raw: unknown): NormalizedRect | null {
  if (!raw || typeof raw !== 'object') return null
  const { x, y, w, h } = raw as Record<string, unknown>
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(w) || !isFiniteNumber(h)) {
    return null
  }
  if (w <= 0.01 || h <= 0.01 || w > 1.001 || h > 1.001) return null
  if (x < -0.001 || y < -0.001 || x + w > 1.002 || y + h > 1.002) return null
  return { x, y, w, h }
}

/**
 * Rebuilds a layout from stored data, filling anything missing or invalid with defaults.
 * Returns null when the essentials (mode and both crop boxes) are unusable.
 */
export function sanitizeStoredLayout(raw: unknown): LayoutConfig | null {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Record<string, unknown>
  const mode = data.mode as LayoutMode
  if (!LAYOUT_MODES.has(mode)) return null
  const gameplayRect = sanitizeRect(data.gameplayRect)
  const facecamRect = sanitizeRect(data.facecamRect)
  if (!gameplayRect || !facecamRect) return null

  const base = getDefaultLayout(mode)
  const num = (key: keyof LayoutConfig, min: number, max: number): number | undefined => {
    const value = data[key]
    return isFiniteNumber(value) && value >= min && value <= max ? value : undefined
  }

  const hudCutouts = sanitizeHudCutouts(data.hudCutouts)
  const camBox = sanitizeRect(data.camBox)
  const gameplayBox = sanitizeRect(data.gameplayBox)
  const wideBlurCamX = num('wideBlurCamX', 0, 1)
  const pipX = num('pipX', 0, 1)
  const pipY = num('pipY', 0, 1)
  const camAspect = num('camAspect', 0.1, 10)
  // Layouts saved before camAspect existed must not inherit the default one
  const { camAspect: _default, ...rest } = base
  return {
    ...rest,
    ...(camAspect !== undefined ? { camAspect } : {}),
    ...(camBox ? { camBox } : {}),
    ...(gameplayBox ? { gameplayBox } : {}),
    ...(pipX !== undefined && pipY !== undefined ? { pipX, pipY } : {}),
    ...(hudCutouts ? { hudCutouts } : {}),
    mode,
    gameplayRect,
    facecamRect,
    splitRatio: num('splitRatio', 0.2, 0.65) ?? base.splitRatio,
    pipPosition: PIP_POSITIONS.has(data.pipPosition as LayoutConfig['pipPosition'])
      ? (data.pipPosition as LayoutConfig['pipPosition'])
      : base.pipPosition,
    pipScale: num('pipScale', 0.2, 1) ?? base.pipScale,
    blurStrength: num('blurStrength', 4, 64) ?? base.blurStrength,
    blurGameplayHeight: num('blurGameplayHeight', 0.3, 1) ?? base.blurGameplayHeight,
    wideBlurShowCam:
      typeof data.wideBlurShowCam === 'boolean' ? data.wideBlurShowCam : base.wideBlurShowCam,
    wideBlurCamScale: num('wideBlurCamScale', 0.3, 1) ?? base.wideBlurCamScale,
    wideBlurCamHeight: num('wideBlurCamHeight', 0.1, 0.6) ?? base.wideBlurCamHeight,
    wideBlurCamY: num('wideBlurCamY', 0, 1) ?? base.wideBlurCamY,
    ...(wideBlurCamX !== undefined ? { wideBlurCamX } : {})
  }
}

export function parseFramingStore(raw: string | null | undefined): FramingStore {
  if (!raw) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return {}
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const store: FramingStore = {}
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!/^\d{2,5}x\d{2,5}$/.test(key) || !value || typeof value !== 'object') continue
    const entry = value as Record<string, unknown>
    const layout = sanitizeStoredLayout(entry.layout)
    if (!layout) continue
    store[key] = {
      layout,
      updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : new Date(0).toISOString()
    }
  }
  return store
}

export function recallFraming(store: FramingStore, resolutionKey: string): LayoutConfig | null {
  return store[resolutionKey]?.layout ?? null
}

export function rememberFraming(
  store: FramingStore,
  resolutionKey: string,
  layout: LayoutConfig,
  now: Date = new Date()
): FramingStore {
  // Memory is per resolution, not per game: one game's HUD must not land on another game's clip
  const { hudCutouts: _perGame, ...framing } = layout
  const next: FramingStore = {
    ...store,
    [resolutionKey]: { layout: framing, updatedAt: now.toISOString() }
  }
  const keys = Object.keys(next)
  if (keys.length <= MAX_REMEMBERED_RESOLUTIONS) return next
  const newestFirst = keys.sort((a, b) => next[b].updatedAt.localeCompare(next[a].updatedAt))
  const trimmed: FramingStore = {}
  for (const key of newestFirst.slice(0, MAX_REMEMBERED_RESOLUTIONS)) {
    trimmed[key] = next[key]
  }
  return trimmed
}
