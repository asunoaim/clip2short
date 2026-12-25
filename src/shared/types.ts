import type { CloseGuardState } from './close-guard'
import type { ClipCheck, LibraryListing, LibraryThumb, RecentDraft } from './library'
import type { ClipSession } from './session'

export type { CloseGuardState }

export type LayoutMode = 'split' | 'pip' | 'wide-blur' | 'blur' | 'full'

export interface NormalizedRect {
  /** 0..1 from left edge of source video */
  x: number
  /** 0..1 from top edge of source video */
  y: number
  /** 0..1 width fraction of source video */
  w: number
  /** 0..1 height fraction of source video */
  h: number
}

export interface PixelRect {
  x: number
  y: number
  w: number
  h: number
}

export interface HudCutout {
  id: string
  /** Region of the source video to copy */
  source: NormalizedRect
  /** Center on the 1080x1920 Short, as fractions */
  cx: number
  cy: number
  /** Width on the Short as a fraction of 1080; height follows the source shape */
  width: number
}

export interface LayoutConfig {
  mode: LayoutMode
  /** Fraction of 1920px height reserved for top facecam in split mode (0.22..0.6, default 0.3333); follows the cam box's shape */
  splitRatio: number
  /** Source region for gameplay (used in split, pip, full) */
  gameplayRect: NormalizedRect
  /** The gameplay box the user chose; gameplayRect is this box in the shape the layout needs */
  gameplayBox?: NormalizedRect
  /** Source region shown as the cam: camBox, trimmed only where the layout can't show its shape */
  facecamRect: NormalizedRect
  /** The cam box the user or detection chose, in any shape */
  camBox?: NormalizedRect
  /** Width / height of facecamRect in source pixels. The cam's slot on the Short takes this shape. */
  camAspect?: number
  /** Corner of the cam in PiP mode, used until it is dragged (pipX/pipY) */
  pipPosition: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
  /** Width of the cam in PiP mode as a fraction of 1080px */
  pipScale: number
  /** Center of a dragged PiP cam as fractions of the Short */
  pipX?: number
  pipY?: number
  /** Background blur sigma for blur / wide-blur mode (10..42) */
  blurStrength: number
  /** Fraction of 1920px height filled by wide gameplay in wide-blur mode (0.45..0.92, default 0.8) */
  blurGameplayHeight?: number
  /** Whether to show the centered top facecam/handcam overlay in wide-blur mode (default true) */
  wideBlurShowCam?: boolean
  /** Width fraction of 1080px for the cam in wide-blur mode (default 0.75) */
  wideBlurCamScale?: number
  /** Cam height in wide-blur layouts saved before camAspect existed */
  wideBlurCamHeight?: number
  /** Top of the cam in wide-blur mode as a fraction of 1920px (default 0.05) */
  wideBlurCamY?: number
  /** Horizontal center of the cam in wide-blur mode as a fraction of 1080px (default 0.5) */
  wideBlurCamX?: number
  /** Copies of the game's HUD placed on the Short, in every layout mode */
  hudCutouts?: HudCutout[]
}

export interface SavedPreset {
  id: string
  name: string
  /** Optional resolution key like "1920x1080" for auto-recall on drop */
  resolutionKey?: string
  layout: LayoutConfig
  /** Optional saved caption style paired with this preset */
  captionStyle?: CaptionStyleConfig
  updatedAt: string
}

export interface AudioTrackInfo {
  /** Stream index inside container (ffprobe stream.index) */
  streamIndex: number
  /** 0-based audio stream index (0:a:0, 0:a:1...) */
  audioIndex: number
  codec: string
  channels: number
  sampleRate: number
  title: string
  /** Optional container start_time offset in seconds */
  startTimeSec?: number
}

export interface AudioMixEntry {
  audioIndex: number
  enabled: boolean
  /** Linear gain 0..2 (1 = 0 dB) */
  gain: number
}

export interface AudioTrackAnalysis {
  audioIndex: number
  speechRatio: number
  isMasterMix: boolean
  containedInTrack: number | null
  role: 'master' | 'mic' | 'game' | 'unknown'
}

/** Identifies the recording's contents, so an export can tell if another file took its place. */
export interface SourceMark {
  sizeBytes: number
  sample: string
}

/** Values for colour tags the recording lacks, named after FFmpeg's setparams options */
export interface ColorDefaults {
  colorspace?: 'bt709' | 'smpte170m'
  color_primaries?: 'bt709'
  color_trc?: 'bt709'
}

export interface ClipMetadata {
  filePath: string
  fileName: string
  /** Size as shown by a player, after rotation and pixel shape */
  width: number
  height: number
  /** The file stores stretched pixels, so frames need resizing to width × height first */
  nonSquarePixels?: true
  fps: number
  durationSec: number
  videoCodec: string
  /** Original video stream only. Some recordings omit this value. */
  videoBitrateBps?: number
  isHdr: boolean
  colorDefaults?: ColorDefaults
  audioTracks: AudioTrackInfo[]
  /** Optional video stream start_time offset in seconds */
  videoStartTimeSec?: number
  source?: SourceMark
}

export interface ImportedClip {
  id: string
  metadata: ClipMetadata
  proxyPath: string
  proxyUrl: string
  proxyFps?: number
  /** Normalized amplitude peaks [0..1] for timeline waveform */
  waveform: number[]
  /** Per-track normalized waveforms keyed by 0-based audioIndex */
  waveformsByTrack?: Record<number, number[]>
  /** Cached per-track preview audio URLs (media://proxy/...) for multi-track preview */
  previewAudioUrls?: Record<number, string>
  audioAnalysis?: AudioTrackAnalysis[]
  recommendedCaptionAudioIndex?: number
  recommendedAudioMix?: AudioMixEntry[]
}

export interface SpeechRange {
  startSec: number
  endSec: number
}

export interface PauseScan extends SpeechRange {
  /** Speech times are relative to the beginning of the scan. */
  speech: SpeechRange[]
}

export interface PauseEdit {
  scan?: PauseScan
  /** Source intervals the editor chose to keep when adjusting padding. */
  restored?: SpeechRange[]
  audioIndex: number
  paddingSec: number
  cuts: SpeechRange[]
}

export interface SpeechRequest extends SpeechRange {
  filePath: string
  audioIndex: number
}

export interface TrimRange extends SpeechRange {
  pauses?: PauseEdit
}

export const SPEECH_MODELS = {
  'small-q5_1': { id: 'small-q5_1', label: 'Small', sizeBytes: 190_085_487 },
  'large-v3-turbo-q5_0': { id: 'large-v3-turbo-q5_0', label: 'Turbo', sizeBytes: 574_041_195 }
} as const

export type WhisperModelId = keyof typeof SPEECH_MODELS

export type CaptionStyleId = 'pop' | 'pill' | 'bold' | 'comic'

/**
 * Caption languages offered in the UI. Every code is a whisper.cpp language code supported by
 * both the Small and Turbo models ('auto' lets Whisper detect the spoken language).
 */
export const CAPTION_LANGUAGE_OPTIONS = [
  { value: 'auto', label: 'Auto' },
  { value: 'ar', label: 'Arabic' },
  { value: 'bg', label: 'Bulgarian' },
  { value: 'ca', label: 'Catalan' },
  { value: 'zh', label: 'Chinese' },
  { value: 'hr', label: 'Croatian' },
  { value: 'cs', label: 'Czech' },
  { value: 'da', label: 'Danish' },
  { value: 'nl', label: 'Dutch' },
  { value: 'en', label: 'English' },
  { value: 'et', label: 'Estonian' },
  { value: 'tl', label: 'Filipino' },
  { value: 'fi', label: 'Finnish' },
  { value: 'fr', label: 'French' },
  { value: 'de', label: 'German' },
  { value: 'el', label: 'Greek' },
  { value: 'he', label: 'Hebrew' },
  { value: 'hi', label: 'Hindi' },
  { value: 'hu', label: 'Hungarian' },
  { value: 'id', label: 'Indonesian' },
  { value: 'it', label: 'Italian' },
  { value: 'ja', label: 'Japanese' },
  { value: 'ko', label: 'Korean' },
  { value: 'lv', label: 'Latvian' },
  { value: 'lt', label: 'Lithuanian' },
  { value: 'ms', label: 'Malay' },
  { value: 'no', label: 'Norwegian' },
  { value: 'fa', label: 'Persian' },
  { value: 'pl', label: 'Polish' },
  { value: 'pt', label: 'Portuguese' },
  { value: 'ro', label: 'Romanian' },
  { value: 'ru', label: 'Russian' },
  { value: 'sr', label: 'Serbian' },
  { value: 'sk', label: 'Slovak' },
  { value: 'sl', label: 'Slovenian' },
  { value: 'es', label: 'Spanish' },
  { value: 'sv', label: 'Swedish' },
  { value: 'th', label: 'Thai' },
  { value: 'tr', label: 'Turkish' },
  { value: 'uk', label: 'Ukrainian' },
  { value: 'vi', label: 'Vietnamese' }
] as const

export type CaptionLanguage = (typeof CAPTION_LANGUAGE_OPTIONS)[number]['value']

export function isCaptionLanguage(value: unknown): value is CaptionLanguage {
  return typeof value === 'string' && CAPTION_LANGUAGE_OPTIONS.some((opt) => opt.value === value)
}

export interface CaptionWord {
  id: string
  text: string
  startSec: number
  endSec: number
  /** 0..1 Whisper token confidence */
  confidence: number
  deleted?: boolean
}

export interface CaptionDocument {
  clipId: string
  language: string
  modelId: WhisperModelId
  audioIndex: number
  transcribedRange: TrimRange
  words: CaptionWord[]
  /** True once the user has manually edited or cut words in this document */
  edited?: boolean
}

export interface CaptionStyleConfig {
  enabled: boolean
  styleId: CaptionStyleId
  /** Vertical center of captions on the 9:16 canvas (0.18..0.84) */
  positionY: number
  manualPosition: boolean
  /** Relative font size multiplier (0.75..1.35) */
  fontScale: number
  /** Hex highlight color for the active spoken word */
  highlightColor: string
  uppercase: boolean
  maxWordsPerCue: 2 | 3 | 4
}

export interface TranscribeRequest {
  clipId: string
  filePath: string
  durationSec: number
  audioIndex: number
  modelId: WhisperModelId
  language: CaptionLanguage
  trimRange?: TrimRange
  videoStartTimeSec?: number
  audioStartTimeSec?: number
}

export type ExportFrameRate = 30 | 60 | 120

export function exportFrameRates(sourceFps: number): readonly ExportFrameRate[] {
  // Match the source rate shown on the timeline, including 119.88 fps recordings.
  return Number.isFinite(sourceFps) && Math.round(sourceFps) >= 120 ? [30, 60, 120] : [30, 60]
}

export interface ExportSettings {
  fps: ExportFrameRate
  bitrateMbps: number
  qualityRatio?: number
  outputPath?: string
  /** Optional custom directory where exported Shorts are written */
  outputDir?: string
}

export type VideoEncoderId = 'h264_nvenc' | 'h264_amf' | 'h264_qsv' | 'h264_mf' | 'libopenh264'

export type WhisperBackend = 'vulkan' | 'cpu' | 'none'

export interface EngineCapabilities {
  ffmpegPath: string | null
  ffprobePath: string | null
  ffmpegFound: boolean
  selectedEncoder: VideoEncoderId | null
  availableEncoders: VideoEncoderId[]
  /** True only when `lgplStatus === 'verified'` */
  lgplVerified: boolean
  /**
   * Outcome of the FFmpeg license check: 'verified' (no GPL/non-free flags), 'gpl' (forbidden
   * flags found), or 'unknown' (the check could not run, e.g. it timed out while antivirus
   * software was still scanning the freshly installed binaries).
   */
  lgplStatus: 'verified' | 'gpl' | 'unknown'
  /** True when an encoder probe timed out, so the encoder list may be incomplete and gets re-probed */
  encoderProbeIncomplete?: boolean
  whisperFound: boolean
  whisperPath: string | null
  vadCliPath: string | null
  whisperBackend: WhisperBackend
  whisperDeviceName: string | null
  whisperDeviceIndex?: number | null
  installedModels: WhisperModelId[]
  vadModelInstalled: boolean
}

export interface JobProgress {
  poster?: { id: string; metadata: ClipMetadata; jpegBase64: string }
  jobId: string
  kind: 'import' | 'export' | 'model-download' | 'transcribe' | 'speech'
  stage: string
  /** 0..100 */
  percent: number
  etaSec: number | null
}

export interface ExportRequest {
  shortName?: string
  clip: ClipMetadata
  layout: LayoutConfig
  trim: TrimRange
  audioMix: AudioMixEntry[]
  settings: ExportSettings
  captions?: {
    doc: CaptionDocument
    style: CaptionStyleConfig
  }
}

export interface ExportResult {
  outputPath: string
  durationMs: number
  sizeBytes: number
  encoderUsed: VideoEncoderId
  /** Real length when the recording ended before the chosen range did */
  endedEarlyAtSec?: number
}

export interface FacecamDetectRequest {
  proxyPath: string
  durationSec: number
  sourceWidth: number
  sourceHeight: number
}

export interface FacecamDetection {
  /** Camera overlay box in the source frame */
  rect: NormalizedRect
  /** Detected face inside the camera, omitted for box-only (handcam) matches */
  face?: NormalizedRect
  /** True when the overlay's own border was found (otherwise cropped around the face) */
  hasBorder: boolean
  /** Whether detection started from a face or fell back to border-and-motion box search */
  source: 'face' | 'box'
}

export type FacecamSearchResult =
  | { status: 'found'; facecam: FacecamDetection }
  | { status: 'none' }
  | { status: 'cancelled' }

export interface Clip2ShortApi {
  getPathForFile: (file: File) => string
  openRelease: (version: string | null) => Promise<void>
  checkForUpdates: () => Promise<{ current: string; update: string | null; canInstall: boolean; retryAt?: number | null }>
  installUpdate: (version: string) => Promise<'blocked' | 'restarting' | { retryAt: number | null }>
  onUpdateProgress: (cb: (percent: number) => void) => () => void
  getCapabilities: () => Promise<EngineCapabilities>
  openFileDialog: () => Promise<string | null>
  planOutput: (source: string, folder?: string, name?: string) => Promise<{ dir: string; file: string }>
  pickOutputFolder: (currentDir?: string) => Promise<string | null>
  importClip: (filePath: string, jobId: string) => Promise<ImportedClip>
  exportShort: (request: ExportRequest, jobId: string) => Promise<ExportResult>
  downloadWhisperModel: (modelId: WhisperModelId, jobId: string) => Promise<EngineCapabilities>
  /** Never rejects for a failed search ('none'); 'cancelled' only after cancelFacecam or on quit */
  detectFacecam: (searchId: string, request: FacecamDetectRequest) => Promise<FacecamSearchResult>
  cancelFacecam: (searchId: string) => Promise<void>
  /** A sheet of small frames for hovering over the timeline; null when it can't be made */
  getHoverFrames: (proxyPath: string, durationSec: number, jobId: string) => Promise<string | null>
  cancelHoverFrames: (jobId: string) => Promise<void>
  detectSpeech: (request: SpeechRequest, jobId: string) => Promise<SpeechRange[]>
  transcribeClip: (request: TranscribeRequest, jobId: string) => Promise<CaptionDocument>
  /** Tells the engine which clip's cached preview files must not be evicted */
  setOpenClip: (clipId: string | null) => void
  pickLibraryFolder: () => Promise<boolean>
  listLibrary: (subpath: string[], showExports: boolean, onFocus?: boolean, page?: number) => Promise<LibraryListing>
  checkLibraryClip: (path: string) => Promise<ClipCheck>
  /** Null when there is no picture; 'later' for files still being written or no longer listed */
  getLibraryThumb: (key: string, jobId: string) => Promise<LibraryThumb | 'later' | null>
  cancelLibraryThumb: (jobId: string) => Promise<void>
  getLibraryFolder: () => Promise<string | null>
  recentDrafts: () => Promise<RecentDraft[]>
  draftSource: (key: string) => Promise<string | null>
  removeDraft: (key: string) => Promise<boolean>
  openLibraryClip: (
    path: string,
    durationSec: number,
    draftKey?: string
  ) => Promise<{ key: string; session: unknown; edited: boolean } | null>
  /** The saved revision; false when the file changed on disk since it was opened */
  saveClipSession: (key: string, session: ClipSession, edited: boolean) => Promise<number | false>
  markClipExported: (key: string, rev: number) => Promise<void>
  cancelJob: (jobId: string) => Promise<void>
  listPresets: () => Promise<SavedPreset[]>
  savePreset: (preset: SavedPreset) => Promise<SavedPreset[]>
  deletePreset: (id: string) => Promise<SavedPreset[]>
  showInFolder: (filePath: string) => Promise<void>
  copyFileToClipboard: (filePath: string) => Promise<void>
  logError: (source: string, message: string, stack?: string) => Promise<void>
  openErrorLog: () => Promise<void>
  onProgress: (cb: (progress: JobProgress) => void) => () => void
  onOpenClipPath: (cb: (filePath: string) => void) => () => void
  /** Tells the main process whether closing the window right now would lose work */
  setCloseGuard: (state: CloseGuardState) => void
}
