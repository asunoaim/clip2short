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
  timestamps?: { from?: string; to?: string }
  offsets?: { from?: number; to?: number }
  id?: number
  p?: number
  t_dtw?: number
}

interface RawWhisperSegment {
  timestamps?: { from?: string; to?: string }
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

/** Maximum time (seconds) a caption word stays on screen without follow-up speech before timing out. */
export const CAPTION_WORD_TIMEOUT_SEC = 1.0
/** Minimum silence gap (seconds) between spoken words that forces a new caption cue. */
export const CAPTION_PAUSE_SPLIT_SEC = 0.35

function estimateWordDurationSec(text: string): number {
  const cleanLen = text.replace(/[.,!?;:…)\]}"'’\s]/g, '').length
  return Math.max(0.24, Math.min(0.75, 0.18 + cleanLen * 0.045))
}

function tokenTextToBytes(text: string): number[] {
  let hasHighCodeUnit = false
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0xff) {
      hasHighCodeUnit = true
      break
    }
  }
  if (hasHighCodeUnit) {
    return Array.from(utf8Encoder.encode(text))
  }
  const bytes = new Array<number>(text.length)
  for (let i = 0; i < text.length; i++) {
    bytes[i] = text.charCodeAt(i) & 0xff
  }
  return bytes
}

function decodeByteArray(bytes: number[]): string {
  return utf8Decoder.decode(new Uint8Array(bytes))
}

function isSpecialToken(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return true
  return SPECIAL_TOKEN_RE.test(trimmed)
}

function startsWithAsciiSpace(bytes: number[]): boolean {
  return bytes.length > 0 && (bytes[0] === 0x20 || bytes[0] === 0x09 || bytes[0] === 0x0a || bytes[0] === 0x0d)
}

function trimLeadingAsciiSpace(bytes: number[]): number[] {
  let idx = 0
  while (idx < bytes.length && (bytes[idx] === 0x20 || bytes[idx] === 0x09 || bytes[idx] === 0x0a || bytes[idx] === 0x0d)) {
    idx++
  }
  return idx === 0 ? bytes : bytes.slice(idx)
}

function splitLongNonSpacedWord(word: CaptionWord): CaptionWord[] {
  // Defensive fallback for CJK / non-spaced scripts so captions never overflow 920px
  const chars = Array.from(word.text)
  if (chars.length <= 8 || !CJK_CHAR_RE.test(word.text)) {
    return [word]
  }
  const chunkSize = 4
  const chunks: string[] = []
  for (let i = 0; i < chars.length; i += chunkSize) {
    chunks.push(chars.slice(i, i + chunkSize).join(''))
  }
  const totalDur = Math.max(0.08, word.endSec - word.startSec)
  return chunks.map((chunk, idx) => {
    const startSec = word.startSec + (totalDur * idx) / chunks.length
    const endSec = word.startSec + (totalDur * (idx + 1)) / chunks.length
    return {
      ...word,
      id: `${word.id}_${idx}`,
      text: chunk,
      startSec,
      endSec: Math.max(startSec + 0.04, endSec)
    }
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

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]
      const rawText = tok.text ?? ''
      if (!rawText || isSpecialToken(rawText)) continue

      const bytes = tokenTextToBytes(rawText)
      const hasLeadingSpace = startsWithAsciiSpace(bytes)
      const cleanBytes = trimLeadingAsciiSpace(bytes)
      if (cleanBytes.length === 0) continue

      const dtwSec = typeof tok.t_dtw === 'number' && tok.t_dtw > 0 ? tok.t_dtw / 100 : null
      const offsetFrom = typeof tok.offsets?.from === 'number' ? tok.offsets.from / 1000 : segStart
      const offsetTo = typeof tok.offsets?.to === 'number' ? tok.offsets.to / 1000 : Math.max(offsetFrom + 0.06, segEnd)

      const tokStart = dtwSec !== null ? dtwSec : offsetFrom
      const tokEnd = dtwSec !== null ? Math.max(offsetTo, dtwSec + 0.08) : Math.max(offsetTo, tokStart + 0.04)
      const prob = typeof tok.p === 'number' && Number.isFinite(tok.p) ? Math.max(0, Math.min(1, tok.p)) : 0.85

      const tentativeStr = decodeByteArray(cleanBytes)
      const isAttachPunct = ATTACH_PUNCTUATION_RE.test(tentativeStr)
      const isPurePunct = PURE_PUNCTUATION_RE.test(tentativeStr)

      if (!current) {
        current = {
          bytes: [...cleanBytes],
          startSec: tokStart,
          endSec: tokEnd,
          hasDtw: dtwSec !== null,
          lastDtwSec: dtwSec,
          probs: [prob]
        }
      } else if (hasLeadingSpace && !isAttachPunct) {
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
        // Subword continuation or attached punctuation: append raw bytes so split UTF-8 decodes whole!
        current.bytes.push(...cleanBytes)
        if (!isPurePunct) {
          // If the leading subword lacked DTW and its coarse offset was pulled early into silence,
          // snap startSec forward to stay tight against the DTW-anchored continuation.
          if (!current.hasDtw && dtwSec !== null && dtwSec - current.startSec > 0.6) {
            current.startSec = Math.max(current.startSec, dtwSec - 0.12)
            current.hasDtw = true
          }
          if (dtwSec !== null) {
            current.lastDtwSec =
              current.lastDtwSec !== null ? Math.max(current.lastDtwSec, dtwSec) : dtwSec
          }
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

    const isLongCjkRun = Array.from(text).length > 8 && CJK_CHAR_RE.test(text)
    const estimatedDur = estimateWordDurationSec(text)

    let startSec = Math.max(0, Math.min(maxDuration - 0.04, item.startSec + timeOffsetSec))
    let endSec = Math.max(startSec + 0.04, Math.min(maxDuration, item.endSec + timeOffsetSec))

    const nextItem = rawWords[i + 1]
    const nextStart = nextItem
      ? Math.max(0, Math.min(maxDuration, nextItem.startSec + timeOffsetSec))
      : null

    if (!isLongCjkRun) {
      if (item.hasDtw) {
        // Whisper's coarse offsets.to frequently stretches 2–5s across trailing silence.
        // Anchor endSec to the word's acoustic DTW tail so pauses remain intact and cues never linger.
        const dtwAnchorEnd =
          (item.lastDtwSec !== null ? item.lastDtwSec + timeOffsetSec : startSec) + estimatedDur
        const maxAcousticEnd = Math.min(
          maxDuration,
          Math.max(dtwAnchorEnd, startSec + estimatedDur)
        )
        if (endSec > maxAcousticEnd) {
          endSec = maxAcousticEnd
        }
      } else if (endSec - startSec > CAPTION_WORD_TIMEOUT_SEC) {
        // Without DTW: detect whether Whisper stretched startSec backward into leading silence
        // (word ends right next to the following word) vs. stretched endSec into trailing silence.
        if (nextStart !== null && nextStart - endSec < 0.45 && endSec - estimatedDur > startSec) {
          startSec = Math.max(prevEnd, endSec - estimatedDur)
        } else {
          endSec = Math.min(maxDuration, startSec + estimatedDur)
        }
      }
    }

    // Prevent backwards jumps relative to previous word
    if (startSec < prevEnd - 0.02) {
      startSec = Math.min(maxDuration - 0.04, prevEnd)
    }

    // Clamp against next word's start if DTW/offset overshot
    if (nextStart !== null && nextStart > startSec + 0.04 && endSec > nextStart) {
      endSec = nextStart
    }

    if (!isLongCjkRun && endSec - startSec > CAPTION_WORD_TIMEOUT_SEC) {
      endSec = Math.min(maxDuration, startSec + CAPTION_WORD_TIMEOUT_SEC)
    }

    endSec = Math.max(startSec + 0.04, Math.min(maxDuration, endSec))
    prevEnd = endSec

    const confidence =
      item.probs.length > 0
        ? item.probs.reduce((acc, p) => acc + p, 0) / item.probs.length
        : 0.85

    const baseWord: CaptionWord = {
      id: `w_${i}`,
      text,
      startSec,
      endSec,
      confidence: Math.max(0, Math.min(1, confidence))
    }

    normalized.push(...splitLongNonSpacedWord(baseWord))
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

/**
 * Finds the first non-deleted transcript word covering `timeSec` in O(log N) time.
 * Matches the [-0.02s, +0.04s] tolerance window used by TranscriptEditor highlighting.
 */
export function findActiveWordId(words: readonly CaptionWord[], timeSec: number): string | null {
  const n = words.length
  if (n === 0 || !Number.isFinite(timeSec)) return null

  // Upper bound: first index whose startSec - 0.02 > timeSec
  let lo = 0
  let hi = n
  const cutoff = timeSec + 0.02
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (words[mid].startSec <= cutoff) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }

  let earliestMatch: string | null = null
  for (let i = lo - 1; i >= 0; i--) {
    const w = words[i]
    if (w.deleted) continue
    if (timeSec <= w.endSec + 0.04) {
      if (timeSec >= w.startSec - 0.02) {
        earliestMatch = w.id
      }
    } else {
      // Words are monotonically non-overlapping, so earlier non-deleted words ended even sooner
      break
    }
  }
  return earliestMatch
}

/**
 * Finds the active cue and active word index for a given playback/export timestamp in O(log N) time.
 */
export function getActiveCueAtTime(
  cues: CaptionCue[],
  timeSec: number
): { cue: CaptionCue; activeWordIndex: number } | null {
  const n = cues.length
  if (n === 0 || !Number.isFinite(timeSec)) return null

  // Upper bound: first cue with startSec - 0.01 > timeSec
  let lo = 0
  let hi = n
  const cutoff = timeSec + 0.01
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (cues[mid].startSec <= cutoff) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }

  let matched: CaptionCue | null = null
  for (let i = lo - 1; i >= 0; i--) {
    const cue = cues[i]
    if (timeSec <= cue.endSec) {
      if (timeSec >= cue.startSec - 0.01) {
        matched = cue
      }
    } else {
      break
    }
  }
  if (!matched) return null

  let activeIdx = 0
  for (let i = 0; i < matched.words.length; i++) {
    if (timeSec >= matched.words[i].startSec - 0.01) {
      activeIdx = i
    }
  }
  return { cue: matched, activeWordIndex: activeIdx }
}

export function getDefaultCaptionStyle(layoutMode: LayoutMode): CaptionStyleConfig {
  // Position captions comfortably above bottom Shorts UI chrome; slightly higher in Split mode near the seam
  const positionY = layoutMode === 'split' ? 0.62 : 0.72
  return {
    enabled: true,
    styleId: 'pop',
    positionY,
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
  opts?: { preserveEnabled?: boolean; positionOverride?: number }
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
  const rawPosY =
    typeof opts?.positionOverride === 'number' ? opts.positionOverride : raw.positionY
  return {
    enabled:
      opts?.preserveEnabled && typeof raw.enabled === 'boolean' ? raw.enabled : true,
    styleId,
    positionY:
      typeof rawPosY === 'number' && Number.isFinite(rawPosY)
        ? Math.max(0.18, Math.min(0.84, rawPosY))
        : fallback.positionY,
    fontScale:
      typeof raw.fontScale === 'number' && Number.isFinite(raw.fontScale)
        ? Math.max(0.75, Math.min(1.35, raw.fontScale))
        : fallback.fontScale,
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

export interface AdjacentMergeCheck {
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
