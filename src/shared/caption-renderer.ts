import type { CaptionDocument, CaptionStyleConfig, CaptionStyleId, PixelRect, TrimRange } from './types'
import { OUTPUT_HEIGHT, OUTPUT_WIDTH, clamp, toEven } from './layout'
import { SAFE_TEXT } from './platform-guides'
import { getActiveCueAtTime, groupWordsIntoCues, type CaptionCue } from './captions'

export const CAPTION_BAND_HEIGHT = 640
const POP_DURATION_MS = 110
const POP_STEPS = 7
const BOLD_BAR_PAD_X = 0.44
const BOLD_BAR_PAD_Y = 0.26
/** Comic letters lean past their measured width */
const COMIC_LEAN = 0.15
/** Wide letters such as Y and W reach slightly past their measured width. */
const POP_LEAN = 0.03

interface CaptionStyleMeta {
  id: CaptionStyleId
  label: string
  fontFamily: string
  fontWeight: number
  baseFontSize: number
  defaultHighlight: string
  popScale: number
  letterSpacing: number
  lineHeightFactor: number
  spaceMin: number
  spaceFactor: number
  shadow: { color: string; blur: number; ox: number; oy: number }
  activeShadow?: { color: string; blur: number; ox: number; oy: number }
  stroke?: { color: string; min: number; factor: number; activeOnly?: false; inactiveOnly?: boolean }
}

export const CAPTION_STYLES: Record<CaptionStyleId, CaptionStyleMeta> = {
  pop: {
    id: 'pop', label: 'Pop', fontFamily: 'Montserrat', fontWeight: 900, baseFontSize: 78,
    defaultHighlight: '#FFE135', popScale: 1.14, letterSpacing: 0, lineHeightFactor: 1.28,
    spaceMin: 26, spaceFactor: 0.44,
    shadow: { color: 'rgba(0, 0, 0, 0.72)', blur: 12, ox: 0, oy: 5 },
    stroke: { color: '#0B0C10', min: 9, factor: 0.16 }
  },
  pill: {
    id: 'pill', label: 'Pill', fontFamily: 'Rubik', fontWeight: 800, baseFontSize: 72,
    defaultHighlight: '#3B82F6', popScale: 1.08, letterSpacing: 0, lineHeightFactor: 1.34,
    spaceMin: 26, spaceFactor: 0.48,
    shadow: { color: 'rgba(0, 0, 0, 0.65)', blur: 12, ox: 0, oy: 4 },
    activeShadow: { color: 'rgba(0, 0, 0, 0.25)', blur: 6, ox: 0, oy: 2 },
    stroke: { color: 'rgba(0, 0, 0, 0.85)', min: 6, factor: 0.11, inactiveOnly: true }
  },
  bold: {
    id: 'bold', label: 'Bold', fontFamily: 'Montserrat', fontWeight: 800, baseFontSize: 68,
    defaultHighlight: '#22D3EE', popScale: 1.05, letterSpacing: 0, lineHeightFactor: 1.28,
    spaceMin: 22, spaceFactor: 0.36,
    shadow: { color: 'rgba(0, 0, 0, 0.5)', blur: 6, ox: 0, oy: 3 }
  },
  comic: {
    id: 'comic', label: 'Comic', fontFamily: 'Bangers', fontWeight: 400, baseFontSize: 90,
    defaultHighlight: '#FF5A36', popScale: 1.14, letterSpacing: 2.5, lineHeightFactor: 1.28,
    spaceMin: 26, spaceFactor: 0.44,
    shadow: { color: 'rgba(0, 0, 0, 0.92)', blur: 0, ox: 5, oy: 7 },
    stroke: { color: '#0A0A0D', min: 10, factor: 0.17 }
  }
}

export const CAPTION_HIGHLIGHT_PRESETS = [
  { label: 'Yellow', color: '#FFE135' },
  { label: 'Electric Blue', color: '#3B82F6' },
  { label: 'Mint', color: '#34D399' },
  { label: 'Coral', color: '#FF5A36' },
  { label: 'White', color: '#FFFFFF' }
] as const

const EMOJI_RE = /\p{Extended_Pictographic}/u
const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

interface GraphemeRun {
  text: string
  isEmoji: boolean
}

function splitGraphemes(text: string): string[] {
  return Array.from(graphemeSegmenter.segment(text), (s) => s.segment)
}

export function segmentTextRuns(text: string): GraphemeRun[] {
  const runs: GraphemeRun[] = []
  for (const g of splitGraphemes(text)) {
    const isEmoji = EMOJI_RE.test(g)
    const last = runs[runs.length - 1]
    if (last && last.isEmoji === isEmoji) last.text += g
    else runs.push({ text: g, isEmoji })
  }
  return runs
}

export function getCaptionBandRect(style: CaptionStyleConfig): PixelRect {
  const centerY = clamp(style.positionY, 0.18, 0.84) * OUTPUT_HEIGHT
  const clampedTop = clamp(Math.round(centerY - CAPTION_BAND_HEIGHT / 2), 0, OUTPUT_HEIGHT - CAPTION_BAND_HEIGHT)
  return { x: 0, y: toEven(clampedTop, 0), w: OUTPUT_WIDTH, h: CAPTION_BAND_HEIGHT }
}

export function getExportCaptionBand(style: CaptionStyleConfig): PixelRect {
  const band = getCaptionBandRect(style)
  const meta = CAPTION_STYLES[style.styleId] ?? CAPTION_STYLES.pop
  const line = meta.baseFontSize * clamp(style.fontScale, 0.75, 1.35) * 1.34 * meta.popScale
  const inset = Math.max(0, band.h / 2 - (Math.ceil(line / 2) * 2 + 72))
  return { ...band, y: band.y + inset, h: band.h - 2 * inset }
}

/** Vertical space a two-line caption can cover, including the active word's growth. */
export function getCaptionTextBounds(style: CaptionStyleConfig): Pick<PixelRect, 'y' | 'h'> {
  const band = getCaptionBandRect(style)
  const meta = CAPTION_STYLES[style.styleId] ?? CAPTION_STYLES.pop
  const fontSize = meta.baseFontSize * clamp(style.fontScale, 0.75, 1.35)
  const half = meta.id === 'bold'
    ? fontSize * (meta.lineHeightFactor + BOLD_BAR_PAD_Y)
    : fontSize * (meta.lineHeightFactor / 2 + meta.popScale * (meta.id === 'pill' ? 0.7 : 0.5)) + 14
  return { y: band.y + band.h / 2 - half, h: 2 * half }
}

function resolveCaptionFrame(
  timeSec: number,
  doc: CaptionDocument | null,
  style: CaptionStyleConfig,
  trimRange?: TrimRange,
  precomputedCues?: CaptionCue[]
) {
  if (!style.enabled || !doc || !doc.words.length) return null
  const cues = precomputedCues ?? groupWordsIntoCues(doc.words, style.maxWordsPerCue, trimRange)
  const hit = getActiveCueAtTime(cues, timeSec)
  if (!hit) return null
  const elapsedMs = Math.max(0, (timeSec - hit.cue.words[hit.activeWordIndex].startSec) * 1000)
  const popStep = elapsedMs >= POP_DURATION_MS ? POP_STEPS : Math.floor((elapsedMs / POP_DURATION_MS) * POP_STEPS)
  return { ...hit, popStep }
}

export function getCaptionFrameKey(
  timeSec: number,
  doc: CaptionDocument | null,
  style: CaptionStyleConfig,
  trimRange?: TrimRange,
  precomputedCues?: CaptionCue[]
): string {
  const resolved = resolveCaptionFrame(timeSec, doc, style, trimRange, precomputedCues)
  if (!resolved) return ''
  const { cue, activeWordIndex, popStep } = resolved
  return [
    cue.id,
    cue.words.map((w) => `${w.id}:${w.text}`).join('|'),
    `w=${activeWordIndex}`,
    `s=${popStep}`,
    style.styleId,
    style.positionY.toFixed(3),
    style.fontScale.toFixed(2),
    style.highlightColor.toLowerCase(),
    style.uppercase ? 'U' : 'n',
    style.maxWordsPerCue
  ].join(';')
}

function contrastTextForHex(hex: string): string {
  const clean = hex.replace('#', '')
  if (clean.length !== 6) return '#FFFFFF'
  const r = parseInt(clean.slice(0, 2), 16) / 255
  const g = parseInt(clean.slice(2, 4), 16) / 255
  const b = parseInt(clean.slice(4, 6), 16) / 255
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.58 ? '#111216' : '#FFFFFF'
}

const LANGUAGE_FALLBACK_FONTS: Record<string, string[]> = {
  ja: ['Yu Gothic UI', 'Meiryo UI', 'Yu Gothic', 'Meiryo'],
  zh: ['Microsoft YaHei UI', 'Microsoft YaHei', 'Microsoft JhengHei UI'],
  ko: ['Malgun Gothic'],
  th: ['Leelawadee UI', 'Leelawadee'],
  hi: ['Nirmala UI'],
  ar: ['Segoe UI'],
  fa: ['Segoe UI'],
  he: ['Segoe UI'],
  el: ['Segoe UI']
}

const BASE_FALLBACK_FONTS = [
  'Segoe UI Variable', 'Segoe UI', 'Yu Gothic UI', 'Malgun Gothic',
  'Microsoft YaHei UI', 'Leelawadee UI', 'Nirmala UI'
]

const RTL_LANGUAGES = new Set(['ar', 'fa', 'he', 'ur', 'yi', 'ps'])
const fallbackStackCache = new Map<string, string>()

export function isRtlCaptionLanguage(language: string | undefined | null): boolean {
  return Boolean(language && RTL_LANGUAGES.has(language.toLowerCase()))
}

export function getCaptionFallbackFontStack(language: string | undefined | null): string {
  const key = (language ?? '').toLowerCase()
  let stack = fallbackStackCache.get(key)
  if (!stack) {
    const unique = Array.from(new Set([...(LANGUAGE_FALLBACK_FONTS[key] ?? []), ...BASE_FALLBACK_FONTS]))
    stack = `${unique.map((f) => `"${f}"`).join(', ')}, system-ui, sans-serif`
    fallbackStackCache.set(key, stack)
  }
  return stack
}

// Scripts whose letters join or stack: never split into per-grapheme calls for letter spacing.
const COMPLEX_SCRIPT_RE = /[֐-ࣿऀ-෿฀-໿က-႟ក-៿]/u

const usesLetterSpacing = (meta: CaptionStyleMeta, run: GraphemeRun): boolean =>
  !run.isEmoji && meta.letterSpacing > 0 && !COMPLEX_SCRIPT_RE.test(run.text)

function buildFontString(meta: CaptionStyleMeta, sizePx: number, isEmoji = false, language?: string): string {
  return isEmoji
    ? `400 ${Math.round(sizePx)}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`
    : `${meta.fontWeight} ${Math.round(sizePx)}px "${meta.fontFamily}", ${getCaptionFallbackFontStack(language)}`
}

function measureWordWidth(
  ctx: CanvasRenderingContext2D,
  runs: GraphemeRun[],
  meta: CaptionStyleMeta,
  fontSize: number,
  language?: string
): number {
  let width = 0
  for (const run of runs) {
    ctx.font = buildFontString(meta, fontSize, run.isEmoji, language)
    if (usesLetterSpacing(meta, run)) {
      // Spaced letters are drawn one by one, without kerning, so measure them the same way.
      const letters = splitGraphemes(run.text)
      for (const letter of letters) width += ctx.measureText(letter).width
      width += meta.letterSpacing * (letters.length - 1)
    } else {
      width += ctx.measureText(run.text).width
    }
  }
  return width
}

function drawSegmentedWord(
  ctx: CanvasRenderingContext2D,
  runs: GraphemeRun[],
  meta: CaptionStyleMeta,
  fontSize: number,
  totalWidth: number,
  fillStyle: string,
  strokeStyle: string | null,
  strokeWidth: number,
  language?: string
): void {
  let cursorX = -totalWidth / 2
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.direction = isRtlCaptionLanguage(language) ? 'rtl' : 'ltr'

  for (const run of runs) {
    ctx.font = buildFontString(meta, fontSize, run.isEmoji, language)
    if (run.isEmoji) {
      ctx.save()
      ctx.shadowColor = 'transparent'
      ctx.shadowBlur = ctx.shadowOffsetX = ctx.shadowOffsetY = 0
      ctx.fillStyle = '#FFFFFF'
      ctx.fillText(run.text, cursorX, 0)
      ctx.restore()
      cursorX += ctx.measureText(run.text).width
      continue
    }
    const spaced = usesLetterSpacing(meta, run)
    const pieces = spaced ? splitGraphemes(run.text) : [run.text]
    const gap = spaced ? meta.letterSpacing : 0
    for (const piece of pieces) {
      if (strokeStyle && strokeWidth > 0) {
        ctx.lineJoin = 'round'
        ctx.miterLimit = 2
        ctx.lineWidth = strokeWidth
        ctx.strokeStyle = strokeStyle
        ctx.strokeText(piece, cursorX, 0)
      }
      ctx.fillStyle = fillStyle
      ctx.fillText(piece, cursorX, 0)
      cursorX += ctx.measureText(piece).width + gap
    }
  }
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2))
}

interface LayoutWord {
  wordIndex: number
  lineIndex: number
  runs: GraphemeRun[]
  width: number
  cx: number
  cy: number
}

export function getWordSpaceWidth(meta: CaptionStyleMeta, fontSize: number): number {
  return Math.max(meta.spaceMin, fontSize * meta.spaceFactor)
}

export function getActiveWordOverhang(meta: CaptionStyleMeta, fontSize: number, wordWidth: number): number {
  const scaleGrowth = (Math.max(0, wordWidth) * Math.max(0, meta.popScale - 1)) / 2
  if (meta.id === 'pill') return scaleGrowth + fontSize * 0.26 * meta.popScale + 6
  if (meta.id === 'comic') return scaleGrowth + Math.max(10, fontSize * 0.17) * 0.55 + 6
  if (meta.id === 'pop') return scaleGrowth + Math.max(9, fontSize * 0.16) * 0.5 + 4
  return scaleGrowth
}

/** Outline and hard shadow outside a word that is not highlighted. */
function getWordEdge(meta: CaptionStyleMeta, fontSize: number): number {
  const stroke = meta.stroke ? Math.max(meta.stroke.min, fontSize * meta.stroke.factor) / 2 : 0
  return stroke + meta.shadow.ox
}

/**
 * Splits words into lines that stay inside the safe width while any word is highlighted.
 * `fits` is false when a single word is too wide at this size.
 */
export function wrapCaptionLines(
  widths: number[], meta: CaptionStyleMeta, fontSize: number
): { lines: Array<Array<{ idx: number; width: number }>>; fits: boolean } {
  const space = getWordSpaceWidth(meta, fontSize)
  const pad = fontSize * (meta.id === 'bold' ? BOLD_BAR_PAD_X : meta.id === 'comic' ? COMIC_LEAN : meta.id === 'pop' ? POP_LEAN : 0)
  // The highlighted word pushes its neighbors outward, so their own edges need room as well.
  const edge = getWordEdge(meta, fontSize)
  const inside = (lineWidth: number, widest: number, neighborEdge = 0) =>
    lineWidth + 2 * (getActiveWordOverhang(meta, fontSize, widest) + neighborEdge + pad) <= SAFE_TEXT.width
  const lines: Array<Array<{ idx: number; width: number }>> = []
  let lineWidth = 0
  let widest = 0
  let fits = true
  widths.forEach((width, idx) => {
    fits &&= inside(width, width)
    const joined = lineWidth + space + width
    if (lines.length && inside(joined, Math.max(widest, width), edge)) {
      lines[lines.length - 1].push({ idx, width })
      lineWidth = joined
      widest = Math.max(widest, width)
    } else {
      lines.push([{ idx, width }])
      lineWidth = widest = width
    }
  })
  return { lines, fits }
}

/** Single Canvas2D caption renderer shared 1:1 by live preview and offscreen RGBA export. */
export function renderCaptions(
  ctx: CanvasRenderingContext2D,
  timeSec: number,
  doc: CaptionDocument | null,
  style: CaptionStyleConfig,
  trimRange?: TrimRange,
  precomputedCues?: CaptionCue[]
): boolean {
  const resolved = resolveCaptionFrame(timeSec, doc, style, trimRange, precomputedCues)
  if (!resolved || !doc) return false

  const { cue, activeWordIndex, popStep } = resolved
  const meta = CAPTION_STYLES[style.styleId] ?? CAPTION_STYLES.pop
  let fontSize = meta.baseFontSize * clamp(style.fontScale, 0.75, 1.35)
  const bandRect = getCaptionBandRect(style)
  const anchorY = bandRect.y + bandRect.h / 2
  const language = doc.language
  const isRtl = isRtlCaptionLanguage(language)
  const wordRuns = cue.words.map((w) => segmentTextRuns(style.uppercase ? w.text.toUpperCase() : w.text))

  let lines: Array<Array<{ idx: number; width: number }>> = []
  let spaceW = 32
  let lineHeight = fontSize * meta.lineHeightFactor

  for (let attempt = 0; attempt < 30; attempt++) {
    ctx.font = buildFontString(meta, fontSize, false, language)
    spaceW = getWordSpaceWidth(meta, fontSize)
    lineHeight = fontSize * meta.lineHeightFactor

    const widths = wordRuns.map((runs) => measureWordWidth(ctx, runs, meta, fontSize, language))
    const wrapped = wrapCaptionLines(widths, meta, fontSize)
    lines = wrapped.lines
    if (wrapped.fits && (lines.length <= 2 || fontSize <= 24)) break
    // A third line is better than tiny text, but one very long word must still fit.
    fontSize = wrapped.fits ? Math.max(24, fontSize * 0.88) : fontSize * 0.88
  }

  const totalBlockH = lines.length * lineHeight
  const topLineCenterY = anchorY - totalBlockH / 2 + lineHeight / 2
  const positioned: LayoutWord[] = []
  let maxLineWidth = 0

  lines.forEach((line, lineIdx) => {
    const lineW = line.reduce((sum, item) => sum + item.width, 0) + spaceW * Math.max(0, line.length - 1)
    maxLineWidth = Math.max(maxLineWidth, lineW)
    let cursorX = OUTPUT_WIDTH / 2 - lineW / 2
    const cy = topLineCenterY + lineIdx * lineHeight
    for (const item of isRtl ? [...line].reverse() : line) {
      positioned.push({ wordIndex: item.idx, lineIndex: lineIdx, runs: wordRuns[item.idx], width: item.width, cx: cursorX + item.width / 2, cy })
      cursorX += item.width + spaceW
    }
  })

  const popT = 1 - Math.pow(1 - clamp(popStep / POP_STEPS, 0, 1), 3)
  const activeScale = 1 + (meta.popScale - 1) * popT

  const activePositioned = positioned.find((w) => w.wordIndex === activeWordIndex)
  if (activePositioned) {
    const lineWords = positioned.filter((w) => w.lineIndex === activePositioned.lineIndex).sort((a, b) => a.cx - b.cx)
    if (lineWords.length > 1) {
      const rawOverhang = getActiveWordOverhang(meta, fontSize, activePositioned.width) * popT
      const activeCx = activePositioned.cx
      const leftmost = lineWords[0]
      const rightmost = lineWords[lineWords.length - 1]
      const leftShift = lineWords.some((w) => w.cx < activeCx)
        ? Math.min(rawOverhang, Math.max(0, leftmost.cx - leftmost.width / 2 - 36))
        : 0
      const rightShift = lineWords.some((w) => w.cx > activeCx)
        ? Math.min(rawOverhang, Math.max(0, OUTPUT_WIDTH - 36 - (rightmost.cx + rightmost.width / 2)))
        : 0
      for (const w of lineWords) {
        if (w.cx < activeCx) w.cx -= leftShift
        else if (w.cx > activeCx) w.cx += rightShift
      }
      maxLineWidth = Math.max(maxLineWidth, rightmost.cx + rightmost.width / 2 - (leftmost.cx - leftmost.width / 2))
    }
  }

  ctx.save()

  if (style.styleId === 'bold') {
    const barW = Math.min(OUTPUT_WIDTH - 64, maxLineWidth + Math.round(fontSize * BOLD_BAR_PAD_X) * 2)
    const barH = Math.min(CAPTION_BAND_HEIGHT - 32, totalBlockH + Math.round(fontSize * BOLD_BAR_PAD_Y) * 2)
    drawRoundedRect(ctx, (OUTPUT_WIDTH - barW) / 2, anchorY - barH / 2, barW, barH, 22)
    ctx.fillStyle = 'rgba(12, 13, 16, 0.78)'
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)'
    ctx.stroke()
  }

  const drawOrder = [
    ...positioned.filter((w) => w.wordIndex !== activeWordIndex),
    ...positioned.filter((w) => w.wordIndex === activeWordIndex)
  ]

  for (const item of drawOrder) {
    const isActive = item.wordIndex === activeWordIndex
    const scale = isActive ? activeScale : 1
    ctx.save()
    ctx.translate(item.cx, item.cy)
    if (isActive && style.styleId === 'comic') ctx.rotate(-0.035)
    ctx.scale(scale, scale)

    if (style.styleId === 'pill' && isActive) {
      const pillW = item.width + fontSize * 0.52
      const pillH = fontSize * 1.4
      drawRoundedRect(ctx, -pillW / 2, -pillH / 2, pillW, pillH, 18)
      ctx.fillStyle = style.highlightColor
      ctx.fill()
    }

    const sh = isActive && meta.activeShadow ? meta.activeShadow : meta.shadow
    ctx.shadowColor = sh.color
    ctx.shadowBlur = sh.blur
    ctx.shadowOffsetX = sh.ox
    ctx.shadowOffsetY = sh.oy

    const fill = isActive
      ? style.styleId === 'pill' ? contrastTextForHex(style.highlightColor) : style.highlightColor
      : '#FFFFFF'
    const hasStroke = Boolean(meta.stroke && (!meta.stroke.inactiveOnly || !isActive))
    drawSegmentedWord(
      ctx,
      item.runs,
      meta,
      fontSize,
      item.width,
      fill,
      hasStroke ? meta.stroke!.color : null,
      hasStroke ? Math.max(meta.stroke!.min, fontSize * meta.stroke!.factor) : 0,
      language
    )
    ctx.restore()
  }

  ctx.restore()
  return true
}
