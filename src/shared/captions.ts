import { clamp } from './layout'
import { insideCut } from './pauses'
import type {
  CaptionDocument,
  CaptionStyleConfig,
  CaptionStyleId,
  CaptionWord,
  LayoutMode,
  TrimRange
} from './types'

export interface CaptionCue {
  id: string
  words: CaptionWord[]
  startSec: number
  endSec: number
}

interface RawWhisperToken {
  text?: string
  offsets?: { from?: number; to?: number }
  p?: number
  t_dtw?: number
}

interface RawWhisperSegment {
  offsets?: { from?: number; to?: number }
  text?: string
  tokens?: RawWhisperToken[]
}

interface RawWhisperJson {
  result?: { language?: string }
  transcription?: RawWhisperSegment[]
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: false })
const utf8Encoder = new TextEncoder()

const SPECIAL_TOKEN_RE =
  /^(?:\[_[^\]]+\]|<\|[^|]+\|>|\[(?:BLANK_AUDIO|MUSIC|APPLAUSE|LAUGHTER|SILENCE|NOISE|INAUDIBLE|SOUND)\]|\((?:music|applause|laughter|silence|blank audio)\))$/i

const ATTACH_PUNCTUATION_RE = /^(?:[.,!?;:…)\]}"'’]+|'(?:s|t|re|ve|ll|d|m)|n't)$/i
const PURE_PUNCTUATION_RE = /^[.,!?;:…)\]}"'’]+$/
const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/u

const CAPTION_WORD_TIMEOUT_SEC = 1.0
const CAPTION_PAUSE_SPLIT_SEC = 0.35

function estimateWordDurationSec(text: string): number {
  const cleanLen = text.replace(/[.,!?;:…)\]}"'’\s]/g, '').length
  return clamp(0.18 + cleanLen * 0.045, 0.24, 0.75)
}

function tokenTextToBytes(text: string): number[] {
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0xff) return Array.from(utf8Encoder.encode(text))
  }
  return Array.from({ length: text.length }, (_, i) => text.charCodeAt(i) & 0xff)
}

const decodeByteArray = (bytes: number[]): string => utf8Decoder.decode(new Uint8Array(bytes))
const isSpecialToken = (raw: string): boolean => !raw.trim() || SPECIAL_TOKEN_RE.test(raw.trim())
const isAsciiSpace = (b: number): boolean => b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d
const isLongCjk = (text: string): boolean => Array.from(text).length > 8 && CJK_CHAR_RE.test(text)

function splitLongNonSpacedWord(word: CaptionWord): CaptionWord[] {
  const chars = Array.from(word.text)
  if (chars.length <= 8 || !CJK_CHAR_RE.test(word.text)) return [word]
  const chunks: string[] = []
  for (let i = 0; i < chars.length; i += 4) chunks.push(chars.slice(i, i + 4).join(''))
  const totalDur = Math.max(0.08, word.endSec - word.startSec)
  return chunks.map((chunk, idx) => {
    const startSec = word.startSec + (totalDur * idx) / chunks.length
    const endSec = word.startSec + (totalDur * (idx + 1)) / chunks.length
    return { ...word, id: `${word.id}_${idx}`, text: chunk, startSec, endSec: Math.max(startSec + 0.04, endSec) }
  })
}

export function sanitizeCaptionWordText(text: string): string {
  return text.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim()
}

/**
 * Parses `whisper-cli.exe -oj -ojf` JSON read as `'latin1'` so multi-byte UTF-8 characters
 * split across BPE tokens (e.g. `ü`, `é`, `ñ`, `ã`, emoji) are reassembled cleanly before UTF-8 decoding.
 */
export function parseWhisperJsonBytes(
  latin1RawJson: string,
  clipDurationSec: number,
  timeOffsetSec = 0
): { words: CaptionWord[]; detectedLanguage: string } {
  const parsed = JSON.parse(latin1RawJson) as RawWhisperJson
  const detectedLanguage = parsed.result?.language?.trim() || 'auto'
  const segments = parsed.transcription ?? []
  const maxDuration = Math.max(0.1, clipDurationSec)

  interface TokenAccum {
    bytes: number[]
    startSec: number
    endSec: number
    hasDtw: boolean
    lastDtwSec: number | null
    probs: number[]
  }

  const rawWords: TokenAccum[] = []

  for (const seg of segments) {
    const segStart = (seg.offsets?.from ?? 0) / 1000
    const segEnd = (seg.offsets?.to ?? seg.offsets?.from ?? 0) / 1000
    const tokens = seg.tokens ?? []

    if (tokens.length === 0 && seg.text) {
      const decodedSeg = decodeByteArray(tokenTextToBytes(seg.text)).trim()
      if (!decodedSeg || isSpecialToken(decodedSeg)) continue
      const splitWords = decodedSeg.split(/\s+/).filter(Boolean)
      const dur = Math.max(0.08, segEnd - segStart)
      splitWords.forEach((w, idx) => {
        const s = segStart + (dur * idx) / splitWords.length
        const e = segStart + (dur * (idx + 1)) / splitWords.length
        rawWords.push({
          bytes: Array.from(utf8Encoder.encode(w)),
          startSec: s,
          endSec: e,
          hasDtw: false,
          lastDtwSec: null,
          probs: [0.85]
        })
      })
      continue
    }

    let current: TokenAccum | null = null
    const flushCurrent = () => {
      if (current && current.bytes.length > 0) {
        rawWords.push(current)
      }
      current = null
    }

    for (const tok of tokens) {
      const rawText = tok.text ?? ''
      if (!rawText || isSpecialToken(rawText)) continue

      const bytes = tokenTextToBytes(rawText)
      const hasLeadingSpace = bytes.length > 0 && isAsciiSpace(bytes[0])
      let trimIdx = 0
      while (trimIdx < bytes.length && isAsciiSpace(bytes[trimIdx])) trimIdx++
      const cleanBytes = trimIdx === 0 ? bytes : bytes.slice(trimIdx)
      if (!cleanBytes.length) continue

      const dtwSec = typeof tok.t_dtw === 'number' && tok.t_dtw > 0 ? tok.t_dtw / 100 : null
      const offsetFrom = typeof tok.offsets?.from === 'number' ? tok.offsets.from / 1000 : segStart
      const offsetTo = typeof tok.offsets?.to === 'number' ? tok.offsets.to / 1000 : Math.max(offsetFrom + 0.06, segEnd)
      const tokStart = dtwSec ?? offsetFrom
      const tokEnd = dtwSec !== null ? Math.max(offsetTo, dtwSec + 0.08) : Math.max(offsetTo, tokStart + 0.04)
      const prob = typeof tok.p === 'number' && Number.isFinite(tok.p) ? clamp(tok.p, 0, 1) : 0.85

      const tentativeStr = decodeByteArray(cleanBytes)
      const isAttachPunct = ATTACH_PUNCTUATION_RE.test(tentativeStr)
      if (!current || (hasLeadingSpace && !isAttachPunct)) {
        flushCurrent()
        current = {
          bytes: [...cleanBytes],
          startSec: tokStart,
          endSec: tokEnd,
          hasDtw: dtwSec !== null,
          lastDtwSec: dtwSec,
          probs: [prob]
        }
      } else {
        // Subword continuation or attached punctuation: append raw bytes so split UTF-8 decodes whole.
        current.bytes.push(...cleanBytes)
        if (!PURE_PUNCTUATION_RE.test(tentativeStr)) {
          if (!current.hasDtw && dtwSec !== null && dtwSec - current.startSec > 0.6) {
            current.startSec = Math.max(current.startSec, dtwSec - 0.12)
            current.hasDtw = true
          }
          if (dtwSec !== null) current.lastDtwSec = current.lastDtwSec !== null ? Math.max(current.lastDtwSec, dtwSec) : dtwSec
          current.endSec = Math.max(current.endSec, tokEnd)
        }
        current.probs.push(prob)
      }
    }

    flushCurrent()
  }

  const normalized: CaptionWord[] = []
  let prevEnd = 0

  for (let i = 0; i < rawWords.length; i++) {
    const item = rawWords[i]
    const text = sanitizeCaptionWordText(decodeByteArray(item.bytes))
    if (!text || isSpecialToken(text)) continue

    const isLongCjkRun = isLongCjk(text)
    const estimatedDur = estimateWordDurationSec(text)

    let startSec = clamp(item.startSec + timeOffsetSec, 0, maxDuration - 0.04)
    let endSec = clamp(item.endSec + timeOffsetSec, startSec + 0.04, maxDuration)

    const nextItem = rawWords[i + 1]
    const nextStart = nextItem ? clamp(nextItem.startSec + timeOffsetSec, 0, maxDuration) : null

    if (!isLongCjkRun) {
      if (item.hasDtw) {
        const dtwAnchorEnd = (item.lastDtwSec !== null ? item.lastDtwSec + timeOffsetSec : startSec) + estimatedDur
        endSec = Math.min(endSec, maxDuration, Math.max(dtwAnchorEnd, startSec + estimatedDur))
      } else if (endSec - startSec > CAPTION_WORD_TIMEOUT_SEC) {
        if (nextStart !== null && nextStart - endSec < 0.45 && endSec - estimatedDur > startSec) {
          startSec = Math.max(prevEnd, endSec - estimatedDur)
        } else {
          endSec = Math.min(maxDuration, startSec + estimatedDur)
        }
      }
    }

    if (startSec < prevEnd - 0.02) startSec = Math.min(maxDuration - 0.04, prevEnd)
    if (nextStart !== null && nextStart > startSec + 0.04 && endSec > nextStart) endSec = nextStart
    if (!isLongCjkRun && endSec - startSec > CAPTION_WORD_TIMEOUT_SEC) {
      endSec = Math.min(maxDuration, startSec + CAPTION_WORD_TIMEOUT_SEC)
    }

    endSec = clamp(endSec, startSec + 0.04, maxDuration)
    prevEnd = endSec

    const confidence = item.probs.length ? item.probs.reduce((acc, p) => acc + p, 0) / item.probs.length : 0.85
    normalized.push(...splitLongNonSpacedWord({ id: `w_${i}`, text, startSec, endSec, confidence: clamp(confidence, 0, 1) }))
  }

  return { words: normalized, detectedLanguage }
}

export function inCaptionRange(word: CaptionWord, trim: TrimRange): boolean {
  return word.endSec > trim.startSec + 0.01 && word.startSec < trim.endSec - 0.01 &&
    !(trim.pauses && insideCut(trim.pauses.cuts, word))
}

/**
 * Groups active (non-deleted) caption words into punchy Shorts cues (2–4 words per cue),
 * breaking cleanly on pauses > 0.35s, sentence punctuation, or line length > 18 chars.
 * Enforces a timeout window (`CAPTION_WORD_TIMEOUT_SEC`, default 1.0s) so captions never
 * linger across long silences or pull post-pause words early.
 * When trimRange is provided, clips strictly to [trimRange.startSec, trimRange.endSec].
 */
export function groupWordsIntoCues(
  words: CaptionWord[],
  maxWordsPerCue: 2 | 3 | 4 = 3,
  trimRange?: TrimRange,
  wordTimeoutSec = CAPTION_WORD_TIMEOUT_SEC
): CaptionCue[] {
  const safeTimeout = Math.max(0.2, wordTimeoutSec)
  const activeWords = words
    .filter((w) => !w.deleted && w.text.trim().length > 0)
    .filter(w => !trimRange || inCaptionRange(w, trimRange))
    .map((w) => {
      const clampedStart = trimRange ? Math.max(trimRange.startSec, w.startSec) : w.startSec
      const maxEnd = clampedStart + safeTimeout
      const cappedEnd = Math.min(w.endSec, maxEnd)
      const finalEnd = trimRange
        ? Math.min(trimRange.endSec, Math.max(clampedStart + 0.04, cappedEnd))
        : Math.max(clampedStart + 0.04, cappedEnd)
      return { ...w, startSec: clampedStart, endSec: finalEnd }
    })

  const cues: CaptionCue[] = []
  let bucket: CaptionWord[] = []
  let bucketChars = 0

  const flush = () => {
    if (bucket.length === 0) return
    const lastWord = bucket[bucket.length - 1]
    // Keep the cue visible up to `safeTimeout` (1.0s) from when the last word started,
    // clamped later against the next cue's start and trimRange.endSec.
    const timeoutEnd = Math.max(lastWord.endSec, lastWord.startSec + safeTimeout)
    const cueEnd = trimRange ? Math.min(trimRange.endSec, timeoutEnd) : timeoutEnd
    cues.push({
      id: `cue_${cues.length}_${bucket[0].id}`,
      words: bucket,
      startSec: bucket[0].startSec,
      endSec: cueEnd
    })
    bucket = []
    bucketChars = 0
  }

  for (const word of activeWords) {
    if (bucket.length > 0) {
      const prev = bucket[bucket.length - 1]
      const gap = word.startSec - prev.endSec
      const endsSentence = /[.!?…]$/.test(prev.text)
      const projectedChars = bucketChars + 1 + word.text.length

      if (
        bucket.length >= maxWordsPerCue ||
        gap > CAPTION_PAUSE_SPLIT_SEC ||
        endsSentence ||
        projectedChars > 18
      ) {
        flush()
      }
    }

    bucket.push(word)
    bucketChars += (bucket.length === 1 ? 0 : 1) + word.text.length
  }

  flush()

  // Prevent a timed-out hold tail from overlapping the next cue's start
  for (let i = 0; i < cues.length - 1; i++) {
    const nextStart = cues[i + 1].startSec
    if (cues[i].endSec > nextStart - 0.01) {
      const minEnd = cues[i].words[cues[i].words.length - 1].startSec + 0.04
      cues[i].endSec = Math.max(minEnd, nextStart - 0.01)
    }
  }

  return cues
}

/** Binary-searches sorted non-overlapping intervals for the earliest entry covering `timeSec`. */
function findCoveringEntry<T extends { startSec: number; endSec: number }>(
  items: readonly T[],
  timeSec: number,
  startPad: number,
  endPad: number,
  skip?: (item: T) => boolean
): T | null {
  if (!items.length || !Number.isFinite(timeSec)) return null
  let lo = 0
  let hi = items.length
  const cutoff = timeSec + startPad
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (items[mid].startSec <= cutoff) lo = mid + 1
    else hi = mid
  }
  let earliest: T | null = null
  for (let i = lo - 1; i >= 0; i--) {
    const item = items[i]
    if (skip?.(item)) continue
    if (timeSec <= item.endSec + endPad) {
      if (timeSec >= item.startSec - startPad) earliest = item
    } else break
  }
  return earliest
}

export function findActiveWordId(words: readonly CaptionWord[], timeSec: number): string | null {
  return findCoveringEntry(words, timeSec, 0.02, 0.04, (w) => Boolean(w.deleted))?.id ?? null
}

export function getActiveCueAtTime(
  cues: CaptionCue[],
  timeSec: number
): { cue: CaptionCue; activeWordIndex: number } | null {
  const matched = findCoveringEntry(cues, timeSec, 0.01, 0)
  if (!matched) return null
  let activeIdx = 0
  for (let i = 0; i < matched.words.length; i++) {
    if (timeSec >= matched.words[i].startSec - 0.01) activeIdx = i
  }
  return { cue: matched, activeWordIndex: activeIdx }
}

export function getDefaultCaptionStyle(layoutMode: LayoutMode): CaptionStyleConfig {
  // Keep the original defaults so we can recognize custom positions in older saves.
  const positionY = layoutMode === 'split' ? 0.62 : 0.72
  return {
    enabled: true,
    styleId: 'pop',
    positionY,
    manualPosition: false,
    fontScale: 1.0,
    highlightColor: '#FFE135',
    uppercase: false,
    maxWordsPerCue: 3
  }
}

const CAPTION_STYLE_IDS = new Set<CaptionStyleId>(['pop', 'pill', 'bold', 'comic'])

/** Fills any missing or invalid caption style field from the layout's default. */
export function sanitizeCaptionStyle(
  raw: Partial<CaptionStyleConfig> | null | undefined,
  fallbackMode: LayoutMode,
  opts?: { preserveEnabled?: boolean }
): CaptionStyleConfig {
  const fallback = getDefaultCaptionStyle(fallbackMode)
  if (!raw || typeof raw !== 'object') return fallback
  const styleId =
    raw.styleId && CAPTION_STYLE_IDS.has(raw.styleId) ? raw.styleId : fallback.styleId
  const maxWordsPerCue =
    raw.maxWordsPerCue === 2 || raw.maxWordsPerCue === 3 || raw.maxWordsPerCue === 4
      ? raw.maxWordsPerCue
      : fallback.maxWordsPerCue
  const highlightColor =
    typeof raw.highlightColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.highlightColor)
      ? raw.highlightColor
      : fallback.highlightColor
  const savedY = typeof raw.positionY === 'number' && Number.isFinite(raw.positionY) ? raw.positionY : null
  const positionY = savedY === null ? fallback.positionY : clamp(savedY, 0.18, 0.84)
  return {
    enabled:
      opts?.preserveEnabled && typeof raw.enabled === 'boolean' ? raw.enabled : true,
    styleId,
    positionY,
    // Older drafts and presets only stored the height.
    manualPosition: savedY !== null && (typeof raw.manualPosition === 'boolean'
      ? raw.manualPosition
      : positionY !== fallback.positionY),
    fontScale: typeof raw.fontScale === 'number' && Number.isFinite(raw.fontScale) ? clamp(raw.fontScale, 0.75, 1.35) : fallback.fontScale,
    highlightColor,
    uppercase: typeof raw.uppercase === 'boolean' ? raw.uppercase : fallback.uppercase,
    maxWordsPerCue
  }
}

export function collectTranscriptText(doc: CaptionDocument): string {
  return doc.words
    .filter((w) => !w.deleted)
    .map((w) => w.text)
    .join(' ')
}

interface AdjacentMergeCheck {
  index: number
  nextIndex: number | null
  blockedByDeleted: boolean
}

/**
 * Checks whether a non-deleted word can safely merge with its immediate neighbor.
 * Refuses merging across a soft-deleted (cut) word so restoring that cut word later
 * can never create overlapping timestamps.
 */
export function inspectAdjacentMerge(
  words: CaptionWord[],
  wordId: string
): AdjacentMergeCheck | null {
  const index = words.findIndex((w) => w.id === wordId)
  if (index < 0 || words[index].deleted) return null
  const next = words[index + 1]
  if (!next) {
    return { index, nextIndex: null, blockedByDeleted: false }
  }
  if (next.deleted) {
    return { index, nextIndex: null, blockedByDeleted: true }
  }
  return { index, nextIndex: index + 1, blockedByDeleted: false }
}

/**
 * Merges a non-deleted word with its immediately adjacent non-deleted neighbor
 * (ideal for fixing Whisper subword splits like "clut" + "ched" -> "clutched").
 * Returns null if at the end or if a cut/deleted word sits immediately next to it.
 */
export function mergeCaptionWordWithNext(words: CaptionWord[], wordId: string): CaptionWord[] | null {
  const check = inspectAdjacentMerge(words, wordId)
  if (!check || check.nextIndex === null) return null

  const first = words[check.index]
  const second = words[check.nextIndex]
  const mergedText = sanitizeCaptionWordText(`${first.text}${second.text}`)
  if (!mergedText) return null

  const mergedWord: CaptionWord = {
    ...first,
    text: mergedText,
    startSec: Math.min(first.startSec, second.startSec),
    endSec: Math.max(first.endSec, second.endSec),
    confidence: 1
  }

  return [...words.slice(0, check.index), mergedWord, ...words.slice(check.nextIndex + 1)]
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export function defaultSplitCursor(text: string): number | null {
  const space = text.search(/\s/)
  if (space > 0) return space
  const segments = Array.from(graphemes.segment(text))
  return segments[Math.ceil(segments.length / 2)]?.index ?? null
}

export function previewCaptionSplit(raw: string, cursor: number): string[] {
  if (cursor <= 0 || cursor >= raw.length || graphemes.segment(raw).containing(cursor)?.index !== cursor) {
    return []
  }
  const left = sanitizeCaptionWordText(raw.slice(0, cursor))
  const right = sanitizeCaptionWordText(raw.slice(cursor))
  return left && right ? [left, right] : []
}

function splitSingleTokenText(raw: string, cursorIndex?: number): string[] {
  if (cursorIndex !== undefined) return previewCaptionSplit(raw, cursorIndex)
  const trimmed = raw.trim()
  if (!trimmed) return []

  // 1. Explicit whitespace split (e.g. user inserted space(s) in split input or word already has spaces)
  const spaceParts = trimmed
    .split(/\s+/)
    .map((part) => sanitizeCaptionWordText(part))
    .filter(Boolean)
  if (spaceParts.length >= 2) {
    return spaceParts
  }

  // 2. Natural punctuation separator (hyphen / slash)
  const sepMatch = /^(.+?)[-–—/](.+)$/.exec(trimmed)
  if (sepMatch) {
    const left = sanitizeCaptionWordText(sepMatch[1])
    const right = sanitizeCaptionWordText(sepMatch[2])
    if (left && right) return [left, right]
  }

  const cursor = defaultSplitCursor(trimmed)
  return cursor === null ? [] : previewCaptionSplit(trimmed, cursor)
}

/**
 * Splits one caption word into two or more timed words with character-proportional timestamps
 * bounded strictly within the original word's [startSec, endSec].
 */
export function splitCaptionWord(
  words: CaptionWord[],
  wordId: string,
  splitInputText?: string,
  cursorIndex?: number
): { words: CaptionWord[]; insertedIds: string[] } | null {
  const index = words.findIndex((w) => w.id === wordId)
  if (index < 0 || words[index].deleted) return null

  const target = words[index]
  const sourceText = splitInputText !== undefined ? splitInputText : target.text
  const parts = splitSingleTokenText(sourceText, cursorIndex)
  if (parts.length < 2) return null

  const existingIds = new Set(words.map((w) => w.id))
  const makeUniqueId = (base: string, partIdx: number): string => {
    let candidate = `${base}_s${partIdx}`
    let suffix = 1
    while (existingIds.has(candidate)) {
      candidate = `${base}_s${partIdx}_${suffix++}`
    }
    existingIds.add(candidate)
    return candidate
  }

  const start = target.startSec
  const end = target.endSec
  if (end <= start) return null
  const span = end - start
  const weights = parts.map((p) => Math.max(1, Array.from(p).length))
  const totalWeight = weights.reduce((acc, w) => acc + w, 0)

  let cumWeight = 0
  const insertedWords: CaptionWord[] = parts.map((part, partIdx) => {
    const segStart = start + (span * cumWeight) / totalWeight
    cumWeight += weights[partIdx]
    const segEnd = partIdx === parts.length - 1 ? end : start + (span * cumWeight) / totalWeight
    return {
      id: makeUniqueId(target.id, partIdx),
      text: part,
      startSec: segStart,
      endSec: segEnd,
      confidence: 1
    }
  })

  const nextWords = [...words.slice(0, index), ...insertedWords, ...words.slice(index + 1)]
  return {
    words: nextWords,
    insertedIds: insertedWords.map((w) => w.id)
  }
}
