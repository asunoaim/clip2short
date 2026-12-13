import type {
  AudioMixEntry,
  CaptionDocument,
  CaptionLanguage,
  CaptionStyleConfig,
  CaptionWord,
  ClipMetadata,
  LayoutConfig,
  TrimRange,
  WhisperModelId
} from './types'
import { isCaptionLanguage } from './types'
import { sanitizeStoredLayout } from './framing-memory'
import { validPauseEdit } from './pauses'
import { sanitizeCaptionStyle } from './captions'

/** Everything needed to reopen or export a library clip exactly as it was left. */
export interface ClipSession {
  version: 1
  metadata: ClipMetadata
  layout: LayoutConfig
  trim: TrimRange
  captions: CaptionDocument | null
  captionStyle: CaptionStyleConfig
  audioMix: AudioMixEntry[]
  captionSourceIndex: number
  /** The language asked for ('auto' stays 'auto'; the document holds the detected one) */
  captionLanguage: CaptionLanguage
  fps: 30 | 60
  bitrateMbps: number
}

const MODELS = new Set<WhisperModelId>(['small-q5_1', 'large-v3-turbo-q5_0'])

type Raw = Record<string, unknown>
const isObj = (v: unknown): v is Raw => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function sanitizeRange(raw: unknown): TrimRange | null {
  if (!isObj(raw) || !isNum(raw.startSec) || !isNum(raw.endSec)) return null
  if (raw.startSec < 0 || raw.endSec <= raw.startSec) return null
  return { startSec: raw.startSec, endSec: raw.endSec }
}

function sanitizeWord(raw: unknown): CaptionWord | null {
  if (!isObj(raw) || typeof raw.id !== 'string' || typeof raw.text !== 'string') return null
  if (!isNum(raw.startSec) || !isNum(raw.endSec) || raw.endSec < raw.startSec) return null
  return {
    id: raw.id,
    text: raw.text,
    startSec: raw.startSec,
    endSec: raw.endSec,
    confidence: isNum(raw.confidence) ? raw.confidence : 1,
    ...(raw.deleted === true ? { deleted: true } : {})
  }
}

function sanitizeCaptions(raw: unknown): CaptionDocument | null {
  if (!isObj(raw) || !Array.isArray(raw.words)) return null
  const range = sanitizeRange(raw.transcribedRange)
  if (!range || !MODELS.has(raw.modelId as WhisperModelId) || !isNum(raw.audioIndex)) return null
  return {
    clipId: typeof raw.clipId === 'string' ? raw.clipId : '',
    language: typeof raw.language === 'string' ? raw.language : 'auto',
    modelId: raw.modelId as WhisperModelId,
    audioIndex: raw.audioIndex,
    transcribedRange: range,
    words: raw.words.map(sanitizeWord).filter((w): w is CaptionWord => w !== null),
    ...(raw.edited === true ? { edited: true } : {})
  }
}

function sanitizeMetadata(raw: unknown): ClipMetadata | null {
  if (!isObj(raw) || typeof raw.filePath !== 'string' || typeof raw.fileName !== 'string') return null
  if (!isNum(raw.width) || !isNum(raw.height) || !isNum(raw.fps) || !isNum(raw.durationSec)) return null
  if (!Array.isArray(raw.audioTracks)) return null
  return raw as unknown as ClipMetadata
}

/** Validates a stored session; anything essential missing makes it unusable (null). */
export function sanitizeSession(raw: unknown, expectedPath: string): ClipSession | null {
  if (!isObj(raw) || raw.version !== 1) return null
  const metadata = sanitizeMetadata(raw.metadata)
  const layout = sanitizeStoredLayout(raw.layout)
  const trim = sanitizeRange(raw.trim)
  const captionStyle =
    layout && isObj(raw.captionStyle)
      ? sanitizeCaptionStyle(raw.captionStyle, layout.mode, { preserveEnabled: true })
      : null
  if (!metadata || !layout || !trim || !captionStyle) return null
  if (trim.endSec > metadata.durationSec + 0.5) return null
  const pauses = (raw.trim as TrimRange).pauses
  if (pauses && validPauseEdit(pauses, trim)) {
    const { audioIndex, paddingSec, cuts, scan, restored } = pauses
    trim.pauses = { audioIndex, paddingSec, cuts }
    if (scan && sanitizeRange(scan) && Array.isArray(scan.speech) && scan.speech.every(sanitizeRange)) {
      trim.pauses.scan = scan
    }
    if (Array.isArray(restored) && restored.every(sanitizeRange)) trim.pauses.restored = restored
  }
  const audioMix = (Array.isArray(raw.audioMix) ? raw.audioMix : []).filter(
    (m): m is AudioMixEntry =>
      isObj(m) && isNum(m.audioIndex) && isNum(m.gain) && typeof m.enabled === 'boolean'
  )
  return {
    version: 1,
    // The path always comes from the opened file, never from the stored file
    metadata: { ...metadata, filePath: expectedPath },
    layout,
    trim,
    captions: sanitizeCaptions(raw.captions),
    captionStyle,
    audioMix,
    captionSourceIndex: isNum(raw.captionSourceIndex) ? raw.captionSourceIndex : 0,
    captionLanguage: isCaptionLanguage(raw.captionLanguage) ? raw.captionLanguage : 'auto',
    fps: raw.fps === 30 ? 30 : 60,
    bitrateMbps: isNum(raw.bitrateMbps) ? Math.max(4, Math.min(40, raw.bitrateMbps)) : 16
  }
}

/** Whether saved captions still fit the current settings (hand-edited text always does). */
export function canReuseTranscript(
  session: Pick<ClipSession, 'captions' | 'captionLanguage' | 'captionSourceIndex' | 'trim'>,
  wanted: { modelId: WhisperModelId; language: CaptionLanguage; audioIndex: number }
): boolean {
  const doc = session.captions
  if (!doc) return false
  if (doc.edited) return true
  return (
    doc.modelId === wanted.modelId &&
    session.captionLanguage === wanted.language &&
    doc.audioIndex === wanted.audioIndex &&
    doc.transcribedRange.startSec <= session.trim.startSec + 0.5 &&
    doc.transcribedRange.endSec >= session.trim.endSec - 0.5
  )
}
