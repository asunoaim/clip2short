import type {
  AudioMixEntry,
  CaptionDocument,
  CaptionLanguage,
  CaptionStyleConfig,
  CaptionWord,
  ClipMetadata,
  ExportFrameRate,
  LayoutConfig,
  TrimRange,
  WhisperModelId
} from './types'
import { exportFrameRates, isCaptionLanguage, SPEECH_MODELS } from './types'
import { isNum, isObj } from './layout'
import { videoMbps } from './quality'
import { sanitizeStoredLayout } from './framing-memory'
import { validPauseEdit } from './pauses'
import { sanitizeCaptionStyle } from './captions'

/** Everything needed to reopen or export a library clip exactly as it was left. */
export interface ClipSession extends ShortEdit {
  version: 1
  metadata: ClipMetadata
  shorts?: ShortList
}

export interface NamedShort {
  id: string
  name: string
  edit: ShortEdit
}

// Only older drafts contain this list. The active edit stays in the original draft fields.
export interface ShortList {
  id: string
  name: string
  before: NamedShort[]
  after: NamedShort[]
}

export function selectShort(rows: NamedShort[], index: number): ShortList {
  const { id, name } = rows[index]
  return { id, name, before: rows.slice(0, index), after: rows.slice(index + 1) }
}

export function listShorts(list: ShortList, edit: ShortEdit): NamedShort[] {
  return [...list.before, { id: list.id, name: list.name, edit }, ...list.after]
}

/** Reopen a saved edit from Home. Keep the others in their original order. */
export function openEarlierShort(session: ClipSession, id: string): ClipSession | null {
  const { version, metadata, shorts, ...current } = session
  if (!shorts) return null
  const rows = listShorts(shorts, current)
  const index = rows.findIndex(row => row.id === id)
  if (index < 0) return null
  return { version, metadata, ...rows[index].edit, shorts: selectShort(rows, index) }
}

export interface ShortEdit {
  layout: LayoutConfig
  trim: TrimRange
  captions: CaptionDocument | null
  captionStyle: CaptionStyleConfig
  audioMix: AudioMixEntry[]
  captionSourceIndex: number
  /** The language asked for ('auto' stays 'auto'; the document holds the detected one) */
  captionLanguage: CaptionLanguage
  fps: ExportFrameRate
  bitrateMbps: number
  /** Missing on older drafts, which keep their fixed target until the user changes it. */
  qualityRatio?: number
}

const MODELS = new Set(Object.keys(SPEECH_MODELS))
type Raw = Record<string, unknown>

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
export function sanitizeSession(
  raw: unknown,
  expectedPath: string,
  { onLoss, sourceFps }: { onLoss?: () => void; sourceFps?: number } = {}
): ClipSession | null {
  if (!isObj(raw) || raw.version !== 1) return null
  const saved = sanitizeMetadata(raw.metadata)
  if (!saved) return null
  const metadata = { ...saved, filePath: expectedPath, fps: sourceFps ?? saved.fps }
  const edit = sanitizeEdit(raw, metadata, onLoss)
  if (!edit) return null
  const session: ClipSession = { version: 1, metadata, ...edit }
  const list = raw.shorts
  if (isObj(list) && typeof list.id === 'string' && typeof list.name === 'string') {
    const ids = new Set([list.id])
    const read = (items: unknown): NamedShort[] => {
      if (!Array.isArray(items)) { onLoss?.(); return [] }
      return items.flatMap((item) => {
        if (!isObj(item) || typeof item.id !== 'string' || ids.has(item.id) ||
            typeof item.name !== 'string' || !isObj(item.edit)) { onLoss?.(); return [] }
        const other = sanitizeEdit(item.edit, metadata, onLoss)
        if (!other) { onLoss?.(); return [] }
        ids.add(item.id)
        return [{ id: item.id, name: item.name, edit: other }]
      })
    }
    session.shorts = { id: list.id, name: list.name, before: read(list.before), after: read(list.after) }
  } else if (list !== undefined) onLoss?.()
  return session
}

function sanitizeEdit(raw: Raw, metadata: ClipMetadata, onLoss?: () => void): ShortEdit | null {
  const layout = sanitizeStoredLayout(raw.layout)
  const trim = sanitizeRange(raw.trim)
  const captionStyle =
    layout && isObj(raw.captionStyle)
      ? sanitizeCaptionStyle(raw.captionStyle, layout.mode, { preserveEnabled: true })
      : null
  if (!layout || !trim || !captionStyle) return null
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
  const captions = sanitizeCaptions(raw.captions)
  if (isObj(raw.captions) && Array.isArray(raw.captions.words) &&
      (captions?.words.length ?? 0) < raw.captions.words.length) onLoss?.()
  const audioMix = (Array.isArray(raw.audioMix) ? raw.audioMix : []).filter(
    (m): m is AudioMixEntry =>
      isObj(m) && isNum(m.audioIndex) && isNum(m.gain) && typeof m.enabled === 'boolean'
  )
  return {
    layout,
    trim,
    captions,
    captionStyle,
    audioMix,
    captionSourceIndex: isNum(raw.captionSourceIndex) ? raw.captionSourceIndex : 0,
    captionLanguage: isCaptionLanguage(raw.captionLanguage) ? raw.captionLanguage : 'auto',
    fps: exportFrameRates(metadata.fps).find(rate => rate === raw.fps) ?? 60,
    bitrateMbps: isNum(raw.bitrateMbps) ? videoMbps(raw.bitrateMbps) : 16,
    ...(isNum(raw.qualityRatio) && raw.qualityRatio > 0 && raw.qualityRatio <= 1
      ? { qualityRatio: raw.qualityRatio } : {})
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
    coversTrim(doc, session.trim)
  )
}

export function coversTrim(doc: CaptionDocument, trim: TrimRange): boolean {
  return doc.transcribedRange.startSec <= trim.startSec + 0.5 &&
    doc.transcribedRange.endSec >= trim.endSec - 0.5
}

/** A completed scan with no speech is different from a scan that never ran. */
export function captionExportIssue(
  edit: Pick<ShortEdit, 'captions' | 'captionStyle' | 'trim'>,
  canTranscribe: boolean
): 'missing' | 'partial' | null {
  if (!edit.captionStyle.enabled) return null
  if (!edit.captions) return canTranscribe ? 'missing' : null
  return coversTrim(edit.captions, edit.trim) ? null : 'partial'
}
