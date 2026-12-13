import type { LayoutConfig, LayoutMode, NormalizedRect, PixelRect } from './types'

export const OUTPUT_WIDTH = 1080
export const OUTPUT_HEIGHT = 1920
export const OUTPUT_ASPECT = OUTPUT_WIDTH / OUTPUT_HEIGHT // 0.5625 (9:16)
export const DEFAULT_WIDE_BLUR_HEIGHT = 0.8
export const DEFAULT_WIDE_BLUR_CAM_SCALE = 0.75
export const DEFAULT_WIDE_BLUR_CAM_HEIGHT = 0.24
export const DEFAULT_WIDE_BLUR_CAM_Y = 0.052
export const SPLIT_RATIO_MIN = 0.22
export const SPLIT_RATIO_MAX = 0.6
/** Floating cam (PiP and Wide Blur) width limits, as fractions of 1080px */
export const FLOATING_CAM_MIN_WIDTH = 0.25
export const FLOATING_CAM_MAX_WIDTH = 1
const FLOATING_CAM_MAX_HEIGHT = 0.6

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

/**
 * Background blur, shared by preview and export so they match.
 * `blurStrength` is the Gaussian sigma in 1080×1920 output pixels. Measured (Electron 45 vs FFmpeg 8.1):
 * Chromium's canvas `blur(Npx)` is a true Gaussian with sigma = N backing pixels, and FFmpeg's `gblur`
 * matches that shape to within ~2.5% at `steps=6` (the default `steps=1` is ~12% sharper at the core).
 */
export const BLUR_GBLUR_STEPS = 6

export function getBlurSigma(blurStrength: number): number {
  return Math.max(8, Math.min(48, Math.round(blurStrength)))
}

/** Canvas blur radius for a preview canvas `previewWidthPx` backing pixels wide. */
export function getPreviewBlurSigma(blurStrength: number, previewWidthPx: number): number {
  return (getBlurSigma(blurStrength) * Math.max(1, previewWidthPx)) / OUTPUT_WIDTH
}

export function toEven(n: number, min = 2): number {
  const rounded = Math.round(n)
  const even = rounded - (rounded % 2)
  return Math.max(min, even)
}

/**
 * Computes exact destination dimensions for split mode.
 * Both halves are guaranteed even pixels summing cleanly to 1920.
 */
export function getSplitDimensions(splitRatio: number): {
  topHeight: number
  bottomHeight: number
} {
  const clamped = clamp(splitRatio, SPLIT_RATIO_MIN, SPLIT_RATIO_MAX)
  const topHeight = toEven(OUTPUT_HEIGHT * clamped, 240)
  const bottomHeight = OUTPUT_HEIGHT - topHeight
  return { topHeight, bottomHeight }
}

/** Size of a floating cam on the Short: never stretched, and shrunk when its shape would be too tall. */
export function getFloatingCamSize(widthFrac: number, aspect: number): { w: number; h: number } {
  const wanted = OUTPUT_WIDTH * clamp(widthFrac, FLOATING_CAM_MIN_WIDTH, FLOATING_CAM_MAX_WIDTH)
  const w = Math.min(wanted, OUTPUT_HEIGHT * FLOATING_CAM_MAX_HEIGHT * aspect)
  return { w: toEven(w), h: toEven(w / aspect) }
}

function placeInFrame(w: number, h: number, x: number, y: number): { x: number; y: number } {
  return {
    x: toEven(clamp(x, 0, OUTPUT_WIDTH - w), 0),
    y: toEven(clamp(y, 0, OUTPUT_HEIGHT - h), 0)
  }
}

export interface WideBlurRects {
  gameplay: PixelRect
  cam: PixelRect | null
}

/**
 * Computes canonical 1080x1920 destination rectangles for Wide Blur mode:
 * - Full-bleed blurred background behind everything
 * - Tall wide gameplay window (default 80% height -> ~25% more horizontal FOV than Full 9:16)
 * - Optional cam in the shape of its source box, anywhere on the Short
 * Shared identically by live preview and FFmpeg export.
 */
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
): WideBlurRects {
  const heightFrac = clamp(layout.blurGameplayHeight ?? DEFAULT_WIDE_BLUR_HEIGHT, 0.45, 0.92)
  const showCam = layout.wideBlurShowCam !== false
  const fgH = toEven(OUTPUT_HEIGHT * heightFrac, 400)
  const margin = OUTPUT_HEIGHT - fgH
  // When top cam is active, leave ~65% of the blur margin on top and ~35% on bottom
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

  return {
    gameplay: { x: 0, y: fgY, w: OUTPUT_WIDTH, h: fgH },
    cam
  }
}

/**
 * Target aspect ratio (width / height in pixels) that a crop box must match
 * so the destination slot on the 1080x1920 Short has zero stretching.
 */
export function getTargetAspect(
  mode: LayoutMode,
  region: 'gameplay' | 'facecam',
  splitRatio: number,
  wideBlur?:
    | number
    | Pick<LayoutConfig, 'blurGameplayHeight' | 'wideBlurCamScale' | 'wideBlurCamHeight'>
): number {
  if (mode === 'split') {
    const { topHeight, bottomHeight } = getSplitDimensions(splitRatio)
    return region === 'facecam' ? OUTPUT_WIDTH / topHeight : OUTPUT_WIDTH / bottomHeight
  }
  if (mode === 'wide-blur') {
    const wbOpts =
      typeof wideBlur === 'number'
        ? { blurGameplayHeight: wideBlur, wideBlurShowCam: true }
        : {
            blurGameplayHeight: wideBlur?.blurGameplayHeight,
            wideBlurCamScale: wideBlur?.wideBlurCamScale,
            wideBlurCamHeight: wideBlur?.wideBlurCamHeight,
            wideBlurShowCam: true
          }
    const { gameplay, cam } = getWideBlurLayoutRects(wbOpts)
    if (region === 'facecam') {
      return cam ? cam.w / cam.h : 16 / 9
    }
    return OUTPUT_WIDTH / gameplay.h
  }
  if (mode === 'pip') {
    return region === 'facecam' ? 16 / 9 : OUTPUT_ASPECT
  }
  if (mode === 'full') {
    return OUTPUT_ASPECT
  }
  // Blur mode uses full 16:9 frame centered
  return 16 / 9
}

/**
 * Builds a centered normalized rect inside a source of (sourceW x sourceH)
 * matching a target pixel aspect ratio.
 */
export function makeAspectRect(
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
  const x = clamp(centerX - w / 2, 0, 1 - w)
  const y = clamp(centerY - h / 2, 0, 1 - h)
  return { x, y, w, h }
}

/**
 * Smart first-drop defaults (Screen Studio principle: edit a good draft immediately).
 */
export function getDefaultLayout(
  mode: LayoutMode = 'split',
  sourceW = 1920,
  sourceH = 1080
): LayoutConfig {
  const splitRatio = 1 / 3 // 640px facecam top + 1280px gameplay bottom
  const gameplayAspect = getTargetAspect(mode === 'blur' ? 'split' : mode, 'gameplay', splitRatio)
  const facecamAspect = getTargetAspect(
    mode === 'blur' || mode === 'full' ? 'split' : mode,
    'facecam',
    splitRatio
  )

  // Gameplay: full height centered horizontally
  const gameplayRect = makeAspectRect(sourceW, sourceH, gameplayAspect, 1.0, 0.5, 0.5)

  // Facecam: sensible streamer webcam region (top-left/bottom-left corner area, easy to drag)
  const facecamRect = makeAspectRect(sourceW, sourceH, facecamAspect, 0.28, 0.16, 0.8)

  return {
    mode,
    splitRatio,
    camAspect: facecamAspect,
    gameplayRect,
    facecamRect,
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

/**
 * Re-locks an existing rect to a new target aspect ratio while preserving its center.
 */
export function lockRectAspect(
  rect: NormalizedRect,
  sourceW: number,
  sourceH: number,
  targetAspect: number
): NormalizedRect {
  const cx = rect.x + rect.w / 2
  const cy = rect.y + rect.h / 2
  return makeAspectRect(sourceW, sourceH, targetAspect, rect.h, cx, cy)
}

/**
 * Converts a normalized rect [0..1] into guaranteed even-aligned source pixel coordinates.
 * Shared identically by live WebGL/Canvas preview UVs and FFmpeg `crop=w:h:x:y`.
 */
export function rectToEvenPixels(
  rect: NormalizedRect,
  sourceW: number,
  sourceH: number
): PixelRect {
  const safeW = Math.max(2, toEven(sourceW))
  const safeH = Math.max(2, toEven(sourceH))

  const w = clamp(toEven(rect.w * safeW, 16), 16, safeW)
  const h = clamp(toEven(rect.h * safeH, 16), 16, safeH)
  const x = clamp(toEven(rect.x * safeW, 0), 0, safeW - w)
  const y = clamp(toEven(rect.y * safeH, 0), 0, safeH - h)
  return { x, y, w, h }
}

/**
 * Computes PiP overlay box in 1080x1920 destination pixels.
 */
export function getPipDestRect(layout: LayoutConfig): PixelRect {
  const margin = 44
  const { w, h } = getFloatingCamSize(layout.pipScale, layout.camAspect ?? 16 / 9)
  if (layout.pipX !== undefined && layout.pipY !== undefined) {
    const cornerX = OUTPUT_WIDTH * layout.pipX - w / 2
    const cornerY = OUTPUT_HEIGHT * layout.pipY - h / 2
    return { ...placeInFrame(w, h, cornerX, cornerY), w, h }
  }
  let x = margin
  let y = margin + 80 // Keep clear of TikTok/Shorts top chrome
  if (layout.pipPosition === 'top-right' || layout.pipPosition === 'bottom-right') {
    x = OUTPUT_WIDTH - w - margin
  }
  if (layout.pipPosition === 'bottom-left' || layout.pipPosition === 'bottom-right') {
    y = OUTPUT_HEIGHT - h - 260 // Keep clear of bottom caption/UI safe zone
  }
  return { ...placeInFrame(w, h, x, y), w, h }
}

/** Whether a layout shows the cam at all. */
export function layoutShowsCam(layout: Pick<LayoutConfig, 'mode' | 'wideBlurShowCam'>): boolean {
  return (
    layout.mode === 'split' ||
    layout.mode === 'pip' ||
    (layout.mode === 'wide-blur' && layout.wideBlurShowCam !== false)
  )
}

/** Cam shapes (width / height in pixels) a layout can show completely. */
export function getCamAspectLimits(mode: LayoutMode): { min: number; max: number } {
  if (mode !== 'split') return { min: 0.4, max: 4 }
  return {
    min: OUTPUT_WIDTH / getSplitDimensions(SPLIT_RATIO_MAX).topHeight,
    max: OUTPUT_WIDTH / getSplitDimensions(SPLIT_RATIO_MIN).topHeight
  }
}

/** The largest centered part of `rect` whose pixel shape is between `min` and `max`. */
export function fitRectToAspect(
  rect: NormalizedRect,
  srcAspect: number,
  { min, max }: { min: number; max: number }
): NormalizedRect {
  const aspect = (rect.w * srcAspect) / rect.h
  if (aspect >= min - 1e-6 && aspect <= max + 1e-6) return rect
  const wanted = clamp(aspect, min, max)
  const w = aspect > wanted ? (rect.h * wanted) / srcAspect : rect.w
  const h = aspect > wanted ? rect.h : (rect.w * srcAspect) / wanted
  return { x: rect.x + (rect.w - w) / 2, y: rect.y + (rect.h - h) / 2, w, h }
}

export type BoxHandle = 'n' | 'e' | 's' | 'w' | 'nw' | 'ne' | 'sw' | 'se'

export const CAM_MIN_SOURCE = 0.05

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
  let w = start.w
  let h = start.h
  if (movesX) w = clamp(west ? start.w - dx : start.w + dx, CAM_MIN_SOURCE, west ? right : 1 - start.x)
  if (movesY) h = clamp(north ? start.h - dy : start.h + dy, CAM_MIN_SOURCE, north ? bottom : 1 - start.y)

  // At a limit the dragged side stops, so a side handle never moves the other dimension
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

/**
 * Makes a layout consistent for a source: the cam's slot takes the shape of its source box, and the
 * gameplay box takes the shape of the space that leaves.
 */
export function normalizeLayoutForSource(
  layout: LayoutConfig,
  sourceW: number,
  sourceH: number
): LayoutConfig {
  if (layout.mode === 'blur') return layout
  const srcAspect = sourceW / Math.max(1, sourceH)
  let next = layout
  if (layoutShowsCam(layout)) {
    let box = layout.camBox ?? layout.facecamRect
    // Older versions stored a 9:16 cam box when the crop was reset in Full
    const isOldFullBox = Math.abs((box.w * srcAspect) / box.h - OUTPUT_ASPECT) < 0.01
    if (!layout.camBox && layout.camAspect === undefined && isOldFullBox) {
      box = lockRectAspect(box, sourceW, sourceH, getTargetAspect('split', 'facecam', 1 / 3))
    }
    const facecamRect = fitRectToAspect(
      box,
      srcAspect,
      getCamAspectLimits(layout.mode)
    )
    // From the pixels that really get cropped, so small boxes are not stretched by rounding
    const cropped = rectToEvenPixels(facecamRect, sourceW, sourceH)
    const camAspect = cropped.w / cropped.h
    next = {
      ...layout,
      facecamRect,
      camAspect,
      splitRatio:
        layout.mode === 'split'
          ? clamp(OUTPUT_WIDTH / camAspect / OUTPUT_HEIGHT, SPLIT_RATIO_MIN, SPLIT_RATIO_MAX)
          : layout.splitRatio
    }
  }
  const gameplayBox = layout.gameplayBox ?? layout.gameplayRect
  return {
    ...next,
    gameplayBox,
    gameplayRect: lockRectAspect(
      gameplayBox,
      sourceW,
      sourceH,
      getTargetAspect(next.mode, 'gameplay', next.splitRatio, next)
    )
  }
}

export interface SnapResult {
  rect: NormalizedRect
  guides: { x?: number; y?: number }
}

const SNAP_THRESHOLD = 0.014

/**
 * Magnetic snapping to center and rule-of-thirds guides during direct canvas dragging.
 */
export function snapRectPosition(rect: NormalizedRect): SnapResult {
  let x = clamp(rect.x, 0, 1 - rect.w)
  let y = clamp(rect.y, 0, 1 - rect.h)
  const guides: { x?: number; y?: number } = {}

  const cx = x + rect.w / 2
  const cy = y + rect.h / 2

  for (const targetX of [0.5, 1 / 3, 2 / 3]) {
    if (Math.abs(cx - targetX) < SNAP_THRESHOLD) {
      x = clamp(targetX - rect.w / 2, 0, 1 - rect.w)
      guides.x = targetX
      break
    }
  }
  for (const targetY of [0.5, 1 / 3, 2 / 3]) {
    if (Math.abs(cy - targetY) < SNAP_THRESHOLD) {
      y = clamp(targetY - rect.h / 2, 0, 1 - rect.h)
      guides.y = targetY
      break
    }
  }

  return { rect: { ...rect, x, y }, guides }
}
