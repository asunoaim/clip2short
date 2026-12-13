import type {
  CaptionDocument,
  CaptionStyleConfig,
  CaptionStyleId,
  PixelRect,
  TrimRange
} from './types'
import { OUTPUT_HEIGHT, OUTPUT_WIDTH } from './layout'
import { getActiveCueAtTime, groupWordsIntoCues, type CaptionCue } from './captions'

export const CAPTION_BAND_HEIGHT = 640
export const CAPTION_MAX_WIDTH = 920
export const POP_DURATION_MS = 110
export const POP_STEPS = 7

export interface CaptionStyleMeta {
  id: CaptionStyleId
  label: string
  fontFamily: string
  fontWeight: number
  baseFontSize: number
  defaultHighlight: string
  popScale: number
  letterSpacing: number
}

export const CAPTION_STYLES: Record<CaptionStyleId, CaptionStyleMeta> = {
  pop: {
    id: 'pop',
    label: 'Pop',
    fontFamily: 'Montserrat',
    fontWeight: 900,
    baseFontSize: 78,
    defaultHighlight: '#FFE135',
    popScale: 1.14,
    letterSpacing: 0
  },
  pill: {
    id: 'pill',
    label: 'Pill',
    fontFamily: 'Rubik',
    fontWeight: 800,
    baseFontSize: 72,
    defaultHighlight: '#3B82F6',
    popScale: 1.08,
    letterSpacing: 0
  },
  bold: {
    id: 'bold',
    label: 'Bold',
    fontFamily: 'Montserrat',
    fontWeight: 800,
    baseFontSize: 68,
    defaultHighlight: '#22D3EE',
    popScale: 1.05,
    letterSpacing: 0
  },
  comic: {
    id: 'comic',
    label: 'Comic',
    fontFamily: 'Bangers',
    fontWeight: 400,
    baseFontSize: 90,
    defaultHighlight: '#FF5A36',
    popScale: 1.14,
    letterSpacing: 2.5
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
const graphemeSegmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null

export interface GraphemeRun {
  text: string
  isEmoji: boolean
}

/**
 * Splits text into contiguous non-emoji and emoji runs using Intl.Segmenter
 * so color emoji are rendered via fillText only (never dark stroke blobs).
 */
export function segmentTextRuns(text: string): GraphemeRun[] {
  const graphemes = graphemeSegmenter
    ? Array.from(graphemeSegmenter.segment(text), (s) => s.segment)
    : Array.from(text)

  const runs: GraphemeRun[] = []
  for (const g of graphemes) {
    const isEmoji = EMOJI_RE.test(g)
    const last = runs[runs.length - 1]
    if (last && last.isEmoji === isEmoji) {
      last.text += g
    } else {
      runs.push({ text: g, isEmoji })
    }
  }
  return runs
}

/**
 * Even-aligned 1080x640 caption band inside the 1080x1920 vertical frame.
 */
export function getCaptionBandRect(style: CaptionStyleConfig): PixelRect {
  const clampedY = Math.max(0.18, Math.min(0.84, style.positionY))
  const centerY = clampedY * OUTPUT_HEIGHT
  const rawTop = Math.round(centerY - CAPTION_BAND_HEIGHT / 2)
  const clampedTop = Math.max(0, Math.min(OUTPUT_HEIGHT - CAPTION_BAND_HEIGHT, rawTop))
  const evenTop = clampedTop - (clampedTop % 2)
  return {
    x: 0,
    y: evenTop,
    w: OUTPUT_WIDTH,
    h: CAPTION_BAND_HEIGHT
  }
}

/**
 * Keep preview's exact anchor, but send fewer transparent rows to the encoder.
 * Allow two lines at full pop size plus 72 px per side for ink, tilt and shadows.
 * The layout shrinks longer cues to fit. Never extend beyond the preview band.
 */
export function getExportCaptionBand(style: CaptionStyleConfig): PixelRect {
  const band = getCaptionBandRect(style)
  const meta = CAPTION_STYLES[style.styleId] ?? CAPTION_STYLES.pop
  const size = meta.baseFontSize * Math.max(0.75, Math.min(1.35, style.fontScale))
  const line = size * 1.34 * meta.popScale
  const half = Math.ceil(line / 2) * 2 + 72
  const inset = Math.max(0, band.h / 2 - half)
  return { ...band, y: band.y + inset, h: band.h - 2 * inset }
}

/**
 * Computes a deterministic render key for a given timestamp so the offscreen export
 * pipeline can send zero-byte `empty` and `repeat` frames during silence or settled text.
 */
export function getCaptionFrameKey(
  timeSec: number,
  doc: CaptionDocument | null,
  style: CaptionStyleConfig,
  trimRange?: TrimRange,
  precomputedCues?: CaptionCue[]
): string {
  if (!style.enabled || !doc || doc.words.length === 0) return ''
  const cues = precomputedCues ?? groupWordsIntoCues(doc.words, style.maxWordsPerCue, trimRange)
  const hit = getActiveCueAtTime(cues, timeSec)
  if (!hit) return ''

  const activeWord = hit.cue.words[hit.activeWordIndex]
  const elapsedMs = Math.max(0, (timeSec - activeWord.startSec) * 1000)
  const popStep =
    elapsedMs >= POP_DURATION_MS ? POP_STEPS : Math.floor((elapsedMs / POP_DURATION_MS) * POP_STEPS)

  const cueTextKey = hit.cue.words.map((w) => `${w.id}:${w.text}`).join('|')
  return [
    hit.cue.id,
    cueTextKey,
    `w=${hit.activeWordIndex}`,
    `s=${popStep}`,
    style.styleId,
    style.positionY.toFixed(3),
    style.fontScale.toFixed(2),
    style.highlightColor.toLowerCase(),
    style.uppercase ? 'U' : 'n',
    style.maxWordsPerCue
  ].join(';')
}

/**
 * Returns dark or light foreground text color that keeps crisp contrast on a solid highlight pill.
 */
function contrastTextForHex(hex: string): string {
  const clean = hex.replace('#', '')
  if (clean.length !== 6) return '#FFFFFF'
  const r = parseInt(clean.slice(0, 2), 16) / 255
  const g = parseInt(clean.slice(2, 4), 16) / 255
  const b = parseInt(clean.slice(4, 6), 16) / 255
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return luminance > 0.58 ? '#111216' : '#FFFFFF'
}

// The bundled caption fonts cover Latin (plus Cyrillic/Vietnamese for Montserrat and Rubik).
// Other scripts fall back to Windows system fonts, listed per language so, e.g., Japanese text
// never borrows Chinese glyph shapes (and vice versa).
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
  'Segoe UI Variable',
  'Segoe UI',
  'Yu Gothic UI',
  'Malgun Gothic',
  'Microsoft YaHei UI',
  'Leelawadee UI',
  'Nirmala UI'
]

const RTL_LANGUAGES = new Set(['ar', 'fa', 'he', 'ur', 'yi', 'ps'])

/** True for right-to-left languages, whose words are laid out right to left in each caption line. */
export function isRtlCaptionLanguage(language: string | undefined | null): boolean {
  return Boolean(language && RTL_LANGUAGES.has(language.toLowerCase()))
}

const fallbackStackCache = new Map<string, string>()

/** Quoted CSS font-family fallback list for a caption language (after the style's own font). */
export function getCaptionFallbackFontStack(language: string | undefined | null): string {
  const key = (language ?? '').toLowerCase()
  const cached = fallbackStackCache.get(key)
  if (cached) return cached
  const families = [...(LANGUAGE_FALLBACK_FONTS[key] ?? []), ...BASE_FALLBACK_FONTS]
  const unique = Array.from(new Set(families))
  const stack = `${unique.map((f) => `"${f}"`).join(', ')}, system-ui, sans-serif`
  fallbackStackCache.set(key, stack)
  return stack
}

// Scripts whose letters join or stack (Hebrew/Arabic, Indic, Thai/Lao, Myanmar, Khmer): drawing them
// one character at a time (for letter spacing) would break shaping, so they're drawn as whole runs.
const COMPLEX_SCRIPT_RE = /[֐-ࣿऀ-෿฀-໿က-႟ក-៿]/u

function splitGraphemes(text: string): string[] {
  return graphemeSegmenter
    ? Array.from(graphemeSegmenter.segment(text), (s) => s.segment)
    : Array.from(text)
}

function usesLetterSpacing(meta: CaptionStyleMeta, run: GraphemeRun): boolean {
  return !run.isEmoji && meta.letterSpacing > 0 && !COMPLEX_SCRIPT_RE.test(run.text)
}

function buildFontString(
  meta: CaptionStyleMeta,
  sizePx: number,
  isEmoji = false,
  language?: string
): string {
  if (isEmoji) {
    return `400 ${Math.round(sizePx)}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`
  }
  return `${meta.fontWeight} ${Math.round(sizePx)}px "${meta.fontFamily}", ${getCaptionFallbackFontStack(language)}`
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
    const m = ctx.measureText(run.text)
    width += m.width
    if (usesLetterSpacing(meta, run)) {
      const graphemeCount = splitGraphemes(run.text).length
      if (graphemeCount > 1) width += meta.letterSpacing * (graphemeCount - 1)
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
  // Paragraph direction for punctuation placement inside right-to-left words
  ctx.direction = isRtlCaptionLanguage(language) ? 'rtl' : 'ltr'

  for (const run of runs) {
    ctx.font = buildFontString(meta, fontSize, run.isEmoji, language)
    if (run.isEmoji) {
      // Never stroke emoji (prevents ugly black outlines around Windows color emoji)
      ctx.save()
      ctx.shadowColor = 'transparent'
      ctx.shadowBlur = 0
      ctx.shadowOffsetX = 0
      ctx.shadowOffsetY = 0
      ctx.fillStyle = '#FFFFFF'
      ctx.fillText(run.text, cursorX, 0)
      ctx.restore()
      cursorX += ctx.measureText(run.text).width
    } else if (usesLetterSpacing(meta, run)) {
      // Step per grapheme cluster (not per code point) so accents and combined emoji stay intact
      for (const ch of splitGraphemes(run.text)) {
        if (strokeStyle && strokeWidth > 0) {
          ctx.lineJoin = 'round'
          ctx.miterLimit = 2
          ctx.lineWidth = strokeWidth
          ctx.strokeStyle = strokeStyle
          ctx.strokeText(ch, cursorX, 0)
        }
        ctx.fillStyle = fillStyle
        ctx.fillText(ch, cursorX, 0)
        cursorX += ctx.measureText(ch).width + meta.letterSpacing
      }
    } else {
      if (strokeStyle && strokeWidth > 0) {
        ctx.lineJoin = 'round'
        ctx.miterLimit = 2
        ctx.lineWidth = strokeWidth
        ctx.strokeStyle = strokeStyle
        ctx.strokeText(run.text, cursorX, 0)
      }
      ctx.fillStyle = fillStyle
      ctx.fillText(run.text, cursorX, 0)
      cursorX += ctx.measureText(run.text).width
    }
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function easeOutBackLite(t: number): number {
  const c = Math.max(0, Math.min(1, t))
  return 1 - Math.pow(1 - c, 3)
}

interface LayoutWord {
  wordIndex: number
  lineIndex: number
  runs: GraphemeRun[]
  width: number
  cx: number
  cy: number
}

/**
 * Computes baseline inter-word spacing that keeps words cleanly separated across all 4 styles.
 */
export function getWordSpaceWidth(meta: CaptionStyleMeta, fontSize: number): number {
  if (meta.id === 'pill') return Math.max(26, fontSize * 0.48)
  if (meta.id === 'bold') return Math.max(22, fontSize * 0.36)
  return Math.max(26, fontSize * 0.44)
}

/**
 * Computes the extra horizontal protrusion (per side, in canonical 1080p px) caused by
 * the active word's pop scale, pill padding, and heavy stroke/shadow so sibling words
 * on the active line glide cleanly aside and never collide even on long words.
 */
export function getActiveWordOverhang(
  meta: CaptionStyleMeta,
  fontSize: number,
  wordWidth: number
): number {
  const scaleGrowth = (Math.max(0, wordWidth) * Math.max(0, meta.popScale - 1)) / 2
  if (meta.id === 'pill') {
    return scaleGrowth + fontSize * 0.26 * meta.popScale + 6
  }
  if (meta.id === 'comic') {
    return scaleGrowth + Math.max(10, fontSize * 0.17) * 0.55 + 6
  }
  if (meta.id === 'pop') {
    return scaleGrowth + Math.max(9, fontSize * 0.16) * 0.5 + 4
  }
  return scaleGrowth
}

/**
 * Single pure Canvas2D caption renderer shared 1:1 by live preview and offscreen RGBA export.
 * Expects `ctx` to already be transformed into canonical `1080×1920` logical coordinates
 * (or band-translated via `ctx.translate(0, -bandRect.y)` for the 1080×640 export band).
 */
export function renderCaptions(
  ctx: CanvasRenderingContext2D,
  timeSec: number,
  doc: CaptionDocument | null,
  style: CaptionStyleConfig,
  trimRange?: TrimRange,
  precomputedCues?: CaptionCue[]
): boolean {
  if (!style.enabled || !doc || doc.words.length === 0) return false
  const cues = precomputedCues ?? groupWordsIntoCues(doc.words, style.maxWordsPerCue, trimRange)
  const hit = getActiveCueAtTime(cues, timeSec)
  if (!hit) return false

  const { cue, activeWordIndex } = hit
  const meta = CAPTION_STYLES[style.styleId] ?? CAPTION_STYLES.pop
  const scaleFactor = Math.max(0.75, Math.min(1.35, style.fontScale))
  let fontSize = meta.baseFontSize * scaleFactor

  const bandRect = getCaptionBandRect(style)
  const anchorY = bandRect.y + bandRect.h / 2

  const language = doc.language
  const isRtl = isRtlCaptionLanguage(language)
  const wordTexts = cue.words.map((w) => (style.uppercase ? w.text.toUpperCase() : w.text))
  const wordRuns = wordTexts.map((t) => segmentTextRuns(t))

  // Wrap lines at scale 1.0 first so active-word pop animation NEVER causes line-break jitter.
  // Shrink font size gently if a long word or >2 lines would clip outside 920px x 640px.
  let lines: Array<Array<{ idx: number; width: number }>> = []
  let spaceW = 32
  let lineHeight = fontSize * 1.28

  for (let attempt = 0; attempt < 12; attempt++) {
    ctx.font = buildFontString(meta, fontSize, false, language)
    spaceW = getWordSpaceWidth(meta, fontSize)
    lineHeight = style.styleId === 'pill' ? fontSize * 1.34 : fontSize * 1.28

    const widths = wordRuns.map((runs) => measureWordWidth(ctx, runs, meta, fontSize, language))
    const maxSingleWord = Math.max(...widths, 1)

    lines = []
    let currentLine: Array<{ idx: number; width: number }> = []
    let currentW = 0

    for (let i = 0; i < widths.length; i++) {
      const w = widths[i]
      const projected = currentLine.length === 0 ? w : currentW + spaceW + w
      if (currentLine.length > 0 && projected > CAPTION_MAX_WIDTH) {
        lines.push(currentLine)
        currentLine = [{ idx: i, width: w }]
        currentW = w
      } else {
        currentLine.push({ idx: i, width: w })
        currentW = projected
      }
    }
    if (currentLine.length > 0) lines.push(currentLine)

    const totalH = lines.length * lineHeight * meta.popScale + 96
    const fitsWidth = maxSingleWord * meta.popScale <= CAPTION_MAX_WIDTH
    const fitsHeight = totalH <= CAPTION_BAND_HEIGHT - 24 && lines.length <= 2

    if (fitsWidth && fitsHeight) break
    const nextSize = Math.max(24, fontSize * 0.88)
    if (nextSize === fontSize) break
    fontSize = nextSize
  }

  // Compute centered positions for every word in canonical 1080x1920 coordinates
  const totalBlockH = lines.length * lineHeight
  const topLineCenterY = anchorY - totalBlockH / 2 + lineHeight / 2

  const positioned: LayoutWord[] = []
  let maxLineWidth = 0

  lines.forEach((line, lineIdx) => {
    const lineW = line.reduce((sum, item) => sum + item.width, 0) + spaceW * Math.max(0, line.length - 1)
    if (lineW > maxLineWidth) maxLineWidth = lineW
    let cursorX = OUTPUT_WIDTH / 2 - lineW / 2
    const cy = topLineCenterY + lineIdx * lineHeight

    // Right-to-left languages read the first word at the right edge of the line
    const ordered = isRtl ? [...line].reverse() : line
    for (const item of ordered) {
      positioned.push({
        wordIndex: item.idx,
        lineIndex: lineIdx,
        runs: wordRuns[item.idx],
        width: item.width,
        cx: cursorX + item.width / 2,
        cy
      })
      cursorX += item.width + spaceW
    }
  })

  // Quantized pop animation progress (matches getCaptionFrameKey steps exactly)
  const activeWord = cue.words[activeWordIndex]
  const elapsedMs = Math.max(0, (timeSec - activeWord.startSec) * 1000)
  const popStep =
    elapsedMs >= POP_DURATION_MS ? POP_STEPS : Math.floor((elapsedMs / POP_DURATION_MS) * POP_STEPS)
  const popT = easeOutBackLite(popStep / POP_STEPS)
  const activeScale = 1 + (meta.popScale - 1) * popT

  // Gently push sibling words on the active line outward by the active word's pop/pill overhang
  // so long active words ("HEADSHOT", "CLUTCHING") never collide with neighbors while keeping
  // line breaks 100% locked.
  const activePositioned = positioned.find((w) => w.wordIndex === activeWordIndex)
  if (activePositioned) {
    // Sorted by on-screen position so the same logic works for left-to-right and right-to-left lines
    const activeLineWords = positioned
      .filter((w) => w.lineIndex === activePositioned.lineIndex)
      .sort((a, b) => a.cx - b.cx)
    if (activeLineWords.length > 1) {
      const rawOverhang = getActiveWordOverhang(meta, fontSize, activePositioned.width) * popT
      const safeMargin = 36
      const activeCx = activePositioned.cx
      const leftmost = activeLineWords[0]
      const rightmost = activeLineWords[activeLineWords.length - 1]
      const maxLeftShift = Math.max(0, leftmost.cx - leftmost.width / 2 - safeMargin)
      const maxRightShift = Math.max(0, OUTPUT_WIDTH - safeMargin - (rightmost.cx + rightmost.width / 2))
      const hasLeftSiblings = activeLineWords.some((w) => w.cx < activeCx)
      const hasRightSiblings = activeLineWords.some((w) => w.cx > activeCx)
      const leftShift = hasLeftSiblings ? Math.min(rawOverhang, maxLeftShift) : 0
      const rightShift = hasRightSiblings ? Math.min(rawOverhang, maxRightShift) : 0

      for (const w of activeLineWords) {
        if (w === activePositioned) continue
        if (w.cx < activeCx) w.cx -= leftShift
        else if (w.cx > activeCx) w.cx += rightShift
      }

      const shiftedLineWidth =
        rightmost.cx + rightmost.width / 2 - (leftmost.cx - leftmost.width / 2)
      if (shiftedLineWidth > maxLineWidth) {
        maxLineWidth = shiftedLineWidth
      }
    }
  }

  ctx.save()

  // Style-specific backdrop for `bold` (clean dark bar behind cue)
  if (style.styleId === 'bold') {
    const padX = Math.round(fontSize * 0.44)
    const padY = Math.round(fontSize * 0.26)
    const barW = Math.min(OUTPUT_WIDTH - 64, maxLineWidth + padX * 2)
    const barH = Math.min(CAPTION_BAND_HEIGHT - 32, totalBlockH + padY * 2)
    const barX = (OUTPUT_WIDTH - barW) / 2
    const barY = anchorY - barH / 2

    drawRoundedRect(ctx, barX, barY, barW, barH, 22)
    ctx.fillStyle = 'rgba(12, 13, 16, 0.78)'
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)'
    ctx.stroke()
  }

  // Draw inactive words first, then active word on top so pop/pill never gets clipped by neighbors
  const drawOrder = [
    ...positioned.filter((w) => w.wordIndex !== activeWordIndex),
    ...positioned.filter((w) => w.wordIndex === activeWordIndex)
  ]

  for (const item of drawOrder) {
    const isActive = item.wordIndex === activeWordIndex
    const scale = isActive ? activeScale : 1

    ctx.save()
    ctx.translate(item.cx, item.cy)
    if (isActive && style.styleId === 'comic') {
      ctx.rotate(-0.035)
    }
    ctx.scale(scale, scale)

    if (style.styleId === 'pill') {
      if (isActive) {
        const padX = fontSize * 0.26
        const padY = fontSize * 0.16
        const pillW = item.width + padX * 2
        const pillH = fontSize * 1.08 + padY * 2
        drawRoundedRect(ctx, -pillW / 2, -pillH / 2, pillW, pillH, 18)
        ctx.fillStyle = style.highlightColor
        ctx.fill()
      }
      ctx.shadowColor = isActive ? 'rgba(0, 0, 0, 0.25)' : 'rgba(0, 0, 0, 0.65)'
      ctx.shadowBlur = isActive ? 6 : 12
      ctx.shadowOffsetX = 0
      ctx.shadowOffsetY = isActive ? 2 : 4

      const textFill = isActive ? contrastTextForHex(style.highlightColor) : '#FFFFFF'
      drawSegmentedWord(
        ctx,
        item.runs,
        meta,
        fontSize,
        item.width,
        textFill,
        isActive ? null : 'rgba(0, 0, 0, 0.85)',
        isActive ? 0 : Math.max(6, fontSize * 0.11),
        language
      )
    } else if (style.styleId === 'bold') {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.5)'
      ctx.shadowBlur = 6
      ctx.shadowOffsetX = 0
      ctx.shadowOffsetY = 3
      drawSegmentedWord(
        ctx,
        item.runs,
        meta,
        fontSize,
        item.width,
        isActive ? style.highlightColor : '#FFFFFF',
        null,
        0,
        language
      )
    } else if (style.styleId === 'comic') {
      // Crisp hard comic ink drop shadow + heavy outline
      ctx.shadowColor = 'rgba(0, 0, 0, 0.92)'
      ctx.shadowBlur = 0
      ctx.shadowOffsetX = 5
      ctx.shadowOffsetY = 7
      drawSegmentedWord(
        ctx,
        item.runs,
        meta,
        fontSize,
        item.width,
        isActive ? style.highlightColor : '#FFFFFF',
        '#0A0A0D',
        Math.max(10, fontSize * 0.17),
        language
      )
    } else {
      // `pop` (default Submagic/CapCut punchy style)
      ctx.shadowColor = 'rgba(0, 0, 0, 0.72)'
      ctx.shadowBlur = 12
      ctx.shadowOffsetX = 0
      ctx.shadowOffsetY = 5
      drawSegmentedWord(
        ctx,
        item.runs,
        meta,
        fontSize,
        item.width,
        isActive ? style.highlightColor : '#FFFFFF',
        '#0B0C10',
        Math.max(9, fontSize * 0.16),
        language
      )
    }

    ctx.restore()
  }

  ctx.restore()
  return true
}
