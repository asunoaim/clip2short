import type { LayoutConfig, LayoutMode, NormalizedRect, PixelRect } from './types'

export const OUTPUT_WIDTH = 1080
export const OUTPUT_HEIGHT = 1920
export const OUTPUT_ASPECT = OUTPUT_WIDTH / OUTPUT_HEIGHT
const DEFAULT_WIDE_BLUR_HEIGHT = 0.8
const DEFAULT_WIDE_BLUR_CAM_SCALE = 0.75
const DEFAULT_WIDE_BLUR_CAM_HEIGHT = 0.24
const DEFAULT_WIDE_BLUR_CAM_Y = 0.052
const SPLIT_RATIO_MIN = 0.22
const SPLIT_RATIO_MAX = 0.6
export const FLOATING_CAM_MIN_WIDTH = 0.25
export const FLOATING_CAM_MAX_WIDTH = 1
const FLOATING_CAM_MAX_HEIGHT = 0.6
export const BLUR_GBLUR_STEPS = 6

export const isObj = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v)
export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

export function overlapArea(a: NormalizedRect, b: NormalizedRect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

export function rectIou(a: NormalizedRect, b: NormalizedRect): number {
  const inter = overlapArea(a, b)
  return inter > 0 ? inter / (a.w * a.h + b.w * b.h - inter) : 0
}

export function getBlurSigma(blurStrength: number): number {
  return clamp(Math.round(blurStrength), 8, 48)
}

export function getPreviewBlurSigma(blurStrength: number, previewWidthPx: number): number {
  return (getBlurSigma(blurStrength) * Math.max(1, previewWidthPx)) / OUTPUT_WIDTH
}

export function toEven(n: number, min = 2): number {
  const rounded = Math.round(n)
  return Math.max(min, rounded - (rounded % 2))
}

export function getSplitDimensions(splitRatio: number): { topHeight: number; bottomHeight: number } {
  const topHeight = toEven(OUTPUT_HEIGHT * clamp(splitRatio, SPLIT_RATIO_MIN, SPLIT_RATIO_MAX), 240)
  return { topHeight, bottomHeight: OUTPUT_HEIGHT - topHeight }
}

function getFloatingCamSize(widthFrac: number, aspect: number): { w: number; h: number } {
  const wanted = OUTPUT_WIDTH * clamp(widthFrac, FLOATING_CAM_MIN_WIDTH, FLOATING_CAM_MAX_WIDTH)
  const w = Math.min(wanted, OUTPUT_HEIGHT * FLOATING_CAM_MAX_HEIGHT * aspect)
  return { w: toEven(w), h: toEven(w / aspect) }
}

export function placeInFrame(w: number, h: number, x: number, y: number): { x: number; y: number } {
  return { x: toEven(clamp(x, 0, OUTPUT_WIDTH - w), 0), y: toEven(clamp(y, 0, OUTPUT_HEIGHT - h), 0) }
}

/** Canonical 1080x1920 destination rects for Wide Blur mode (shared by preview and FFmpeg export). */
export function getWideBlurLayoutRects(
  layout: Pick<
    LayoutConfig,
    | 'blurGameplayHeight'
    | 'wideBlurShowCam'
    | 'wideBlurCamScale'
    | 'wideBlurCamHeight'
    | 'wideBlurCamY'
    | 'wideBlurCamX'
    | 'camAspect'
  >
): { gameplay: PixelRect; cam: PixelRect | null } {
  const showCam = layout.wideBlurShowCam !== false
  const fgH = toEven(OUTPUT_HEIGHT * clamp(layout.blurGameplayHeight ?? DEFAULT_WIDE_BLUR_HEIGHT, 0.45, 0.92), 400)
  const margin = OUTPUT_HEIGHT - fgH
  const fgY = toEven(showCam ? margin * 0.65 : margin / 2, 0)

  let cam: PixelRect | null = null
  if (showCam) {
    const camScale = layout.wideBlurCamScale ?? DEFAULT_WIDE_BLUR_CAM_SCALE
    const legacyHeight = clamp(layout.wideBlurCamHeight ?? DEFAULT_WIDE_BLUR_CAM_HEIGHT, 0.14, 0.45)
    const aspect = layout.camAspect ?? (OUTPUT_WIDTH * camScale) / (OUTPUT_HEIGHT * legacyHeight)
    const { w, h } = getFloatingCamSize(camScale, aspect)
    const x = OUTPUT_WIDTH * (layout.wideBlurCamX ?? 0.5) - w / 2
    const y = OUTPUT_HEIGHT * (layout.wideBlurCamY ?? DEFAULT_WIDE_BLUR_CAM_Y)
    cam = { ...placeInFrame(w, h, x, y), w, h }
  }

  return { gameplay: { x: 0, y: fgY, w: OUTPUT_WIDTH, h: fgH }, cam }
}

export function getTargetAspect(
  mode: LayoutMode,
  region: 'gameplay' | 'facecam',
  splitRatio: number,
  wideBlur?: number | Pick<LayoutConfig, 'blurGameplayHeight' | 'wideBlurCamScale' | 'wideBlurCamHeight'>
): number {
  if (mode === 'split') {
    const { topHeight, bottomHeight } = getSplitDimensions(splitRatio)
    return OUTPUT_WIDTH / (region === 'facecam' ? topHeight : bottomHeight)
  }
  if (mode === 'wide-blur') {
    const opts = typeof wideBlur === 'number' ? { blurGameplayHeight: wideBlur } : wideBlur
    const { gameplay, cam } = getWideBlurLayoutRects({ ...opts, wideBlurShowCam: true })
    return region === 'facecam' ? cam!.w / cam!.h : OUTPUT_WIDTH / gameplay.h
  }
  if (mode === 'pip') return region === 'facecam' ? 16 / 9 : OUTPUT_ASPECT
  return mode === 'full' ? OUTPUT_ASPECT : 16 / 9
}

function makeAspectRect(
  sourceW: number,
  sourceH: number,
  targetAspect: number,
  heightFraction: number,
  centerX = 0.5,
  centerY = 0.5
): NormalizedRect {
  const srcAspect = sourceW / Math.max(1, sourceH)
  let h = clamp(heightFraction, 0.08, 1)
  let w = (h * targetAspect) / srcAspect
  if (w > 1) {
    w = 1
    h = (w * srcAspect) / targetAspect
  }
  return { x: clamp(centerX - w / 2, 0, 1 - w), y: clamp(centerY - h / 2, 0, 1 - h), w, h }
}

export function getDefaultLayout(mode: LayoutMode = 'split', sourceW = 1920, sourceH = 1080): LayoutConfig {
  const splitRatio = 1 / 3
  const gameplayAspect = getTargetAspect(mode === 'blur' ? 'split' : mode, 'gameplay', splitRatio)
  const facecamAspect = getTargetAspect(mode === 'blur' || mode === 'full' ? 'split' : mode, 'facecam', splitRatio)
  return {
    mode,
    splitRatio,
    camAspect: facecamAspect,
    gameplayRect: makeAspectRect(sourceW, sourceH, gameplayAspect, 1.0, 0.5, 0.5),
    facecamRect: makeAspectRect(sourceW, sourceH, facecamAspect, 0.28, 0.16, 0.8),
    pipPosition: 'top-right',
    pipScale: 0.38,
    blurStrength: 24,
    blurGameplayHeight: DEFAULT_WIDE_BLUR_HEIGHT,
    wideBlurShowCam: true,
    wideBlurCamScale: DEFAULT_WIDE_BLUR_CAM_SCALE,
    wideBlurCamHeight: DEFAULT_WIDE_BLUR_CAM_HEIGHT,
    wideBlurCamY: DEFAULT_WIDE_BLUR_CAM_Y
  }
}

function lockRectAspect(rect: NormalizedRect, sourceW: number, sourceH: number, targetAspect: number): NormalizedRect {
  return makeAspectRect(sourceW, sourceH, targetAspect, rect.h, rect.x + rect.w / 2, rect.y + rect.h / 2)
}

export function rectToEvenPixels(rect: NormalizedRect, sourceW: number, sourceH: number): PixelRect {
  const safeW = Math.max(2, toEven(sourceW))
  const safeH = Math.max(2, toEven(sourceH))
  const w = clamp(toEven(rect.w * safeW, 16), 16, safeW)
  const h = clamp(toEven(rect.h * safeH, 16), 16, safeH)
  return { x: clamp(toEven(rect.x * safeW, 0), 0, safeW - w), y: clamp(toEven(rect.y * safeH, 0), 0, safeH - h), w, h }
}

export function getPipDestRect(layout: LayoutConfig): PixelRect {
  const margin = 44
  const { w, h } = getFloatingCamSize(layout.pipScale, layout.camAspect ?? 16 / 9)
  if (layout.pipX !== undefined && layout.pipY !== undefined) {
    return { ...placeInFrame(w, h, OUTPUT_WIDTH * layout.pipX - w / 2, OUTPUT_HEIGHT * layout.pipY - h / 2), w, h }
  }
  const x = layout.pipPosition.endsWith('right') ? OUTPUT_WIDTH - w - margin : margin
  const y = layout.pipPosition.startsWith('bottom') ? OUTPUT_HEIGHT - h - 260 : margin + 80
  return { ...placeInFrame(w, h, x, y), w, h }
}

export function layoutShowsCam(layout: Pick<LayoutConfig, 'mode' | 'wideBlurShowCam'>): boolean {
  return layout.mode === 'split' || layout.mode === 'pip' || (layout.mode === 'wide-blur' && layout.wideBlurShowCam !== false)
}

export function getCamAspectLimits(mode: LayoutMode): { min: number; max: number } {
  if (mode !== 'split') return { min: 0.4, max: 4 }
  return {
    min: OUTPUT_WIDTH / getSplitDimensions(SPLIT_RATIO_MAX).topHeight,
    max: OUTPUT_WIDTH / getSplitDimensions(SPLIT_RATIO_MIN).topHeight
  }
}

function fitRectToAspect(rect: NormalizedRect, srcAspect: number, { min, max }: { min: number; max: number }): NormalizedRect {
  const aspect = (rect.w * srcAspect) / rect.h
  if (aspect >= min - 1e-6 && aspect <= max + 1e-6) return rect
  const wanted = clamp(aspect, min, max)
  const w = aspect > wanted ? (rect.h * wanted) / srcAspect : rect.w
  const h = aspect > wanted ? rect.h : (rect.w * srcAspect) / wanted
  return { x: rect.x + (rect.w - w) / 2, y: rect.y + (rect.h - h) / 2, w, h }
}

export type BoxHandle = 'n' | 'e' | 's' | 'w' | 'nw' | 'ne' | 'sw' | 'se'
const CAM_MIN_SOURCE = 0.05

/** Resizes the cam box to any shape the layout can show. The side opposite the handle stays put. */
export function resizeCamRect(
  start: NormalizedRect,
  handle: BoxHandle,
  dx: number,
  dy: number,
  srcAspect: number,
  mode: LayoutMode
): NormalizedRect {
  const right = start.x + start.w
  const bottom = start.y + start.h
  const west = handle.includes('w')
  const north = handle.includes('n')
  const movesX = west || handle.includes('e')
  const movesY = north || handle.includes('s')
  let w = movesX ? clamp(west ? start.w - dx : start.w + dx, CAM_MIN_SOURCE, west ? right : 1 - start.x) : start.w
  let h = movesY ? clamp(north ? start.h - dy : start.h + dy, CAM_MIN_SOURCE, north ? bottom : 1 - start.y) : start.h

  const { min, max } = getCamAspectLimits(mode)
  const aspect = (w * srcAspect) / h
  if (aspect > max) {
    if (movesX) w = (h * max) / srcAspect
    else h = (w * srcAspect) / max
  } else if (aspect < min) {
    if (movesY) h = (w * srcAspect) / min
    else w = (h * min) / srcAspect
  }
  return { x: west ? right - w : start.x, y: north ? bottom - h : start.y, w, h }
}

export function normalizeLayoutForSource(layout: LayoutConfig, sourceW: number, sourceH: number): LayoutConfig {
  if (layout.mode === 'blur') return layout
  const srcAspect = sourceW / Math.max(1, sourceH)
  let next = layout
  if (layoutShowsCam(layout)) {
    let box = layout.camBox ?? layout.facecamRect
    // Older versions stored a 9:16 cam box when the crop was reset in Full
    if (!layout.camBox && layout.camAspect === undefined && Math.abs((box.w * srcAspect) / box.h - OUTPUT_ASPECT) < 0.01) {
      box = lockRectAspect(box, sourceW, sourceH, getTargetAspect('split', 'facecam', 1 / 3))
    }
    const facecamRect = fitRectToAspect(box, srcAspect, getCamAspectLimits(layout.mode))
    const cropped = rectToEvenPixels(facecamRect, sourceW, sourceH)
    const camAspect = cropped.w / cropped.h
    next = {
      ...layout,
      facecamRect,
      camAspect,
      splitRatio: layout.mode === 'split'
        ? clamp(OUTPUT_WIDTH / camAspect / OUTPUT_HEIGHT, SPLIT_RATIO_MIN, SPLIT_RATIO_MAX)
        : layout.splitRatio
    }
  }
  const gameplayBox = layout.gameplayBox ?? layout.gameplayRect
  return {
    ...next,
    gameplayBox,
    gameplayRect: lockRectAspect(gameplayBox, sourceW, sourceH, getTargetAspect(next.mode, 'gameplay', next.splitRatio, next))
  }
}

const SNAP_THRESHOLD = 0.014
const SNAP_TARGETS = [0.5, 1 / 3, 2 / 3]

function snapAxis(pos: number, size: number): [number, number | undefined] {
  const clamped = clamp(pos, 0, 1 - size)
  const target = SNAP_TARGETS.find((t) => Math.abs(clamped + size / 2 - t) < SNAP_THRESHOLD)
  return target !== undefined ? [clamp(target - size / 2, 0, 1 - size), target] : [clamped, undefined]
}

export function snapRectPosition(rect: NormalizedRect): { rect: NormalizedRect; guides: { x?: number; y?: number } } {
  const [x, gx] = snapAxis(rect.x, rect.w)
  const [y, gy] = snapAxis(rect.y, rect.h)
  return {
    rect: { ...rect, x, y },
    guides: { ...(gx !== undefined ? { x: gx } : {}), ...(gy !== undefined ? { y: gy } : {}) }
  }
}
