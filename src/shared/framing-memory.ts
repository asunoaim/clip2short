import type { LayoutConfig, LayoutMode, NormalizedRect } from './types'
import { getDefaultLayout, isNum, isObj } from './layout'
import { sanitizeHudCutouts } from './hud'

interface RememberedFraming {
  layout: LayoutConfig
  updatedAt: string
}

type FramingStore = Record<string, RememberedFraming>

export const MAX_REMEMBERED_RESOLUTIONS = 24

const LAYOUT_MODES = new Set<LayoutMode>(['split', 'pip', 'wide-blur', 'blur', 'full'])
const PIP_POSITIONS = new Set<LayoutConfig['pipPosition']>(['top-left', 'top-right', 'bottom-left', 'bottom-right'])

export function getResolutionKey(width: number, height: number): string {
  return `${Math.round(width)}x${Math.round(height)}`
}

function sanitizeRect(raw: unknown): NormalizedRect | null {
  if (!isObj(raw)) return null
  const { x, y, w, h } = raw
  if (!isNum(x) || !isNum(y) || !isNum(w) || !isNum(h)) return null
  if (w <= 0.01 || h <= 0.01 || w > 1.001 || h > 1.001) return null
  if (x < -0.001 || y < -0.001 || x + w > 1.002 || y + h > 1.002) return null
  return { x, y, w, h }
}

/** Rebuilds a layout from stored data, returning null if mode or either crop box is invalid. */
export function sanitizeStoredLayout(raw: unknown): LayoutConfig | null {
  if (!isObj(raw)) return null
  const mode = raw.mode as LayoutMode
  if (!LAYOUT_MODES.has(mode)) return null
  const gameplayRect = sanitizeRect(raw.gameplayRect)
  const facecamRect = sanitizeRect(raw.facecamRect)
  if (!gameplayRect || !facecamRect) return null

  const base = getDefaultLayout(mode)
  const num = (key: keyof LayoutConfig, min: number, max: number): number | undefined => {
    const v = raw[key]
    return isNum(v) && v >= min && v <= max ? v : undefined
  }
  const hudCutouts = sanitizeHudCutouts(raw.hudCutouts)
  const camBox = sanitizeRect(raw.camBox)
  const gameplayBox = sanitizeRect(raw.gameplayBox)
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
    ...(wideBlurCamX !== undefined ? { wideBlurCamX } : {}),
    mode,
    gameplayRect,
    facecamRect,
    splitRatio: num('splitRatio', 0.2, 0.65) ?? base.splitRatio,
    pipPosition: PIP_POSITIONS.has(raw.pipPosition as LayoutConfig['pipPosition'])
      ? (raw.pipPosition as LayoutConfig['pipPosition'])
      : base.pipPosition,
    pipScale: num('pipScale', 0.2, 1) ?? base.pipScale,
    blurStrength: num('blurStrength', 4, 64) ?? base.blurStrength,
    blurGameplayHeight: num('blurGameplayHeight', 0.3, 1) ?? base.blurGameplayHeight,
    wideBlurShowCam: typeof raw.wideBlurShowCam === 'boolean' ? raw.wideBlurShowCam : base.wideBlurShowCam,
    wideBlurCamScale: num('wideBlurCamScale', 0.3, 1) ?? base.wideBlurCamScale,
    wideBlurCamHeight: num('wideBlurCamHeight', 0.1, 0.6) ?? base.wideBlurCamHeight,
    wideBlurCamY: num('wideBlurCamY', 0, 1) ?? base.wideBlurCamY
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
  if (!isObj(parsed)) return {}
  const store: FramingStore = {}
  for (const [key, value] of Object.entries(parsed)) {
    if (!/^\d{2,5}x\d{2,5}$/.test(key) || !isObj(value)) continue
    const layout = sanitizeStoredLayout(value.layout)
    if (!layout) continue
    store[key] = { layout, updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : new Date(0).toISOString() }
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
  const { hudCutouts: _perGame, ...framing } = layout
  const next: FramingStore = { ...store, [resolutionKey]: { layout: framing, updatedAt: now.toISOString() } }
  const keys = Object.keys(next)
  if (keys.length <= MAX_REMEMBERED_RESOLUTIONS) return next
  return Object.fromEntries(
    keys.sort((a, b) => next[b].updatedAt.localeCompare(next[a].updatedAt))
      .slice(0, MAX_REMEMBERED_RESOLUTIONS)
      .map((key) => [key, next[key]])
  )
}
