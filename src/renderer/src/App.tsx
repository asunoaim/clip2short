import { useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect, type RefObject } from 'react'
import { importProblem, exportProblem, type DraftStatus } from './lib/mediaErrors'
import { captionSummary, exportName } from './short-queue'
import { joinPreview, outputDuration, retrim, skipPause } from '@shared/pauses'
import { ShortsDialog } from './components/ShortsDialog'
import {
  canReuseTranscript, captionExportIssue, coversTrim, listShorts, matchingTranscript,
  sanitizeSession, selectShort, type ClipSession, type ShortList, type ShortEdit
} from '@shared/session'
import { PauseControls } from './components/PauseControls'
import { Film, X } from 'lucide-react'
import { Tooltip } from '@base-ui/react/tooltip'
import { Dialog } from '@base-ui/react/dialog'
import type {
  AudioMixEntry,
  CaptionDocument,
  CaptionLanguage,
  CaptionStyleConfig,
  CaptionStyleId,
  EngineCapabilities,
  ExportFrameRate,
  ExportResult,
  ExportSettings,
  FacecamDetection,
  ImportedClip,
  JobProgress,
  LayoutConfig,
  LayoutMode,
  SavedPreset,
  SpeechRange,
  TrimRange,
  WhisperModelId
} from '@shared/types'
import { getDefaultLayout, layoutShowsCam, normalizeLayoutForSource } from '@shared/layout'
import {
  getResolutionKey,
  parseFramingStore,
  recallFraming,
  rememberFraming
} from '@shared/framing-memory'
import { rectIou } from '@shared/facecam-detect'
import { MAX_HUD_CUTOUTS, createHudCutout, sanitizeHudCutouts } from '@shared/hud'
import { computeMixedWaveform, previewAudioMix } from '@shared/audio-analysis'
import {
  mergeCaptionWordWithNext,
  sanitizeCaptionStyle,
  splitCaptionWord
} from '@shared/captions'
import { stepFrame } from '@shared/timeline'
import {
  initialSelection,
  clampTrimRange,
  formatCompactDuration
} from '@shared/timecode'
import {
  createHistory,
  mapHistory,
  pushHistory,
  redoHistory,
  switchShortHistory,
  undoHistory,
  type HistoryStack
} from '@shared/history'
import { ShortcutReference } from './components/ShortcutReference'
import { TitleBar } from './components/TitleBar'
import { DropZone } from './components/DropZone'
import { LayoutRail } from './components/LayoutRail'
import { CropCanvas } from './components/CropCanvas'
import { VerticalPreview } from './components/VerticalPreview'
import { TrimBar } from './components/TrimBar'
import { Inspector, type FacecamStatus, type InspectorTab } from './components/Inspector'
import { ExportToast } from './components/ExportToast'
import { CamPreviewBox } from './components/CamPreviewBox'
import { HudPreviewBoxes } from './components/HudPreviewBoxes'
import { LibraryPanel } from './components/LibraryPanel'
import { useLibrary } from './lib/useLibrary'
import { releasePreviewAudio, resumePreviewAudio, setPreviewGain } from './lib/previewAudio'
import { PlaybackClock } from './lib/playbackClock'
import { loadCaptionFontStylesheets } from './lib/captionFonts'

type EditorSnapshot = Omit<ShortEdit, 'fps' | 'bitrateMbps'>
type SpeechChange = { modelId?: WhisperModelId; language?: CaptionLanguage; audioIndex?: number }

interface StoredCaptionPrefs {
  styleId?: CaptionStyleId
  fontScale?: number
  highlightColor?: string
  uppercase?: boolean
  maxWordsPerCue?: 2 | 3 | 4
  positionYByMode?: Partial<Record<LayoutMode, number>>
}

const AUTO_CAPTIONS_KEY = 'clip2short:auto-caption-new-shorts'

function readAutoCaptions(): boolean {
  try {
    return window.localStorage.getItem(AUTO_CAPTIONS_KEY) !== 'off'
  } catch {
    return true
  }
}

const LAST_CAPTION_STYLE_KEY = 'clip2short:last-caption-style'
const EXPORT_OUTPUT_DIR_KEY = 'clip2short:export-output-dir'
const FRAMING_MEMORY_KEY = 'clip2short:framing-by-resolution'

function loadSavedOutputDir(): string | undefined {
  try {
    const val = window.localStorage.getItem(EXPORT_OUTPUT_DIR_KEY)?.trim()
    return val || undefined
  } catch {
    return undefined
  }
}

function saveOutputDir(dir?: string): void {
  try {
    const trimmed = dir?.trim()
    if (trimmed) {
      window.localStorage.setItem(EXPORT_OUTPUT_DIR_KEY, trimmed)
    } else {
      window.localStorage.removeItem(EXPORT_OUTPUT_DIR_KEY)
    }
  } catch {
    // Ignore storage errors
  }
}

function loadRememberedFraming(resolutionKey: string): LayoutConfig | null {
  try {
    const store = parseFramingStore(window.localStorage.getItem(FRAMING_MEMORY_KEY))
    return recallFraming(store, resolutionKey)
  } catch {
    return null
  }
}

function saveRememberedFraming(resolutionKey: string, layout: LayoutConfig): void {
  try {
    const store = parseFramingStore(window.localStorage.getItem(FRAMING_MEMORY_KEY))
    window.localStorage.setItem(
      FRAMING_MEMORY_KEY,
      JSON.stringify(rememberFraming(store, resolutionKey, layout))
    )
  } catch {
    // Ignore storage quota / disabled storage errors
  }
}

function readStoredCaptionPrefs(): StoredCaptionPrefs {
  try {
    const raw = window.localStorage.getItem(LAST_CAPTION_STYLE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as StoredCaptionPrefs
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function loadLastCaptionStyle(fallbackMode: LayoutMode): CaptionStyleConfig {
  const stored = readStoredCaptionPrefs()
  const modePos = stored.positionYByMode?.[fallbackMode]
  return sanitizeCaptionStyle(stored, fallbackMode, {
    preserveEnabled: false,
    positionOverride: typeof modePos === 'number' ? modePos : undefined
  })
}

function saveLastCaptionStyle(style: CaptionStyleConfig, layoutMode: LayoutMode): void {
  try {
    const existing = readStoredCaptionPrefs()
    const nextPrefs: StoredCaptionPrefs = {
      styleId: style.styleId,
      fontScale: style.fontScale,
      highlightColor: style.highlightColor,
      uppercase: style.uppercase,
      maxWordsPerCue: style.maxWordsPerCue,
      positionYByMode: {
        ...(existing.positionYByMode ?? {}),
        [layoutMode]: style.positionY
      }
    }
    window.localStorage.setItem(LAST_CAPTION_STYLE_KEY, JSON.stringify(nextPrefs))
  } catch {
    // Ignore storage quota / disabled storage errors
  }
}

function withLayout(snapshot: EditorSnapshot, layout: LayoutConfig): EditorSnapshot {
  if (layout.mode === snapshot.layout.mode) return { ...snapshot, layout }
  const positionY = loadLastCaptionStyle(layout.mode).positionY
  return { ...snapshot, layout, captionStyle: { ...snapshot.captionStyle, positionY } }
}

function applyFacecam(
  layout: LayoutConfig,
  found: FacecamDetection,
  sourceWidth: number,
  sourceHeight: number
): LayoutConfig {
  return normalizeLayoutForSource(
    {
      ...layout,
      mode: layoutShowsCam(layout) ? layout.mode : 'split',
      facecamRect: found.rect,
      camBox: found.rect
    },
    sourceWidth,
    sourceHeight
  )
}

interface SessionParts {
  shorts?: ShortList
  snapshot: EditorSnapshot
  fps: ExportFrameRate
  bitrateMbps: number
}

function toEdit({ snapshot, fps, bitrateMbps }: SessionParts): ShortEdit {
  return { ...snapshot, fps, bitrateMbps }
}

function toSession(clip: ImportedClip, parts: SessionParts): ClipSession {
  return { version: 1, metadata: clip.metadata, ...toEdit(parts), shorts: parts.shorts }
}

function firstShort(): ShortList {
  return { id: crypto.randomUUID(), name: 'Short 1', before: [], after: [] }
}

/** The state a clip opens with: its saved session, else remembered framing, preset, or defaults. */
function buildInitialState(
  imported: ImportedClip,
  presets: SavedPreset[],
  opts: { session: ClipSession | null; captionLanguage: CaptionLanguage; autoCaptions: boolean }
): { parts: SessionParts; framing: 'session' | 'remembered' | 'preset' | 'default' } {
  const { width, height, durationSec, fps, audioTracks } = imported.metadata
  const { session } = opts
  if (session) {
    const { layout, trim, captions, captionStyle } = session
    return {
      framing: 'session',
      parts: {
        snapshot: {
          layout: normalizeLayoutForSource(layout, width, height),
          trim: retrim(trim, clampTrimRange(trim.startSec, trim.endSec, durationSec)),
          captions,
          captionStyle,
          captionSourceIndex: session.captionSourceIndex,
          captionLanguage: session.captionLanguage,
          audioMix: audioTracks.map(
            (t) =>
              session.audioMix.find((m) => m.audioIndex === t.audioIndex) ?? {
                audioIndex: t.audioIndex,
                enabled: false,
                gain: 1
              }
          )
        },
        fps: session.fps,
        bitrateMbps: session.bitrateMbps
      }
    }
  }

  // Framing priority: the crop last used at this resolution, then a preset saved for it,
  // then smart defaults.
  const resKey = getResolutionKey(width, height)
  const remembered = loadRememberedFraming(resKey)
  const matched = remembered ? undefined : presets.find((p) => p.resolutionKey === resKey)
  const layout = remembered
    ? normalizeLayoutForSource(remembered, width, height)
    : matched
      ? normalizeLayoutForSource(
          { ...matched.layout, hudCutouts: sanitizeHudCutouts(matched.layout.hudCutouts) },
          width,
          height
        )
      : getDefaultLayout('full', width, height)
  return {
    framing: remembered ? 'remembered' : matched ? 'preset' : 'default',
    parts: {
      snapshot: {
        layout,
        trim: initialSelection(durationSec),
        captions: null,
        captionSourceIndex: imported.recommendedCaptionAudioIndex ?? audioTracks[0]?.audioIndex ?? 0,
        captionLanguage: opts.captionLanguage,
        captionStyle: {
          ...(matched?.captionStyle
            ? sanitizeCaptionStyle(matched.captionStyle, layout.mode)
            : loadLastCaptionStyle(layout.mode)),
          enabled: opts.autoCaptions
        },
        audioMix:
          imported.recommendedAudioMix && imported.recommendedAudioMix.length > 0
            ? imported.recommendedAudioMix
            : audioTracks.map((t, idx) => ({
                audioIndex: t.audioIndex,
                enabled: idx === 0,
                gain: 1
              }))
      },
      fps: fps >= 50 ? 60 : 30,
      bitrateMbps: 16
    }
  }
}

// Clip IDs include the recording's path, size and modification time.
const SOURCE_KEY = 'clip2short.speechSources.v1'

function speechSources(): Array<[string, number]> {
  try {
    const saved = JSON.parse(localStorage.getItem(SOURCE_KEY) ?? '[]')
    if (Array.isArray(saved)) {
      return saved.filter((v) => Array.isArray(v) && typeof v[0] === 'string' && Number.isInteger(v[1]))
    }
  } catch {
    // Storage can be unavailable.
  }
  return []
}

function rememberSource(id: string, index: number): void {
  try {
    const recent = speechSources().filter(([key]) => key !== id).slice(-99)
    localStorage.setItem(SOURCE_KEY, JSON.stringify([...recent, [id, index]]))
  } catch {
    // The selection still applies to the open clip.
  }
}

const NON_TEXT_INPUT_TYPES = new Set([
  'range',
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'color'
])

function isTextEntryTarget(target: HTMLElement | null): boolean {
  if (!target) return false
  const tag = target.tagName
  if (tag === 'TEXTAREA') return true
  if (tag === 'INPUT') {
    const inputType = (target as HTMLInputElement).type?.toLowerCase() ?? 'text'
    return !NON_TEXT_INPUT_TYPES.has(inputType)
  }
  if (target.isContentEditable) return true
  return target.getAttribute('role') === 'textbox'
}

function isSelectOrComboboxTarget(target: HTMLElement | null): boolean {
  if (!target) return false
  return target.tagName === 'SELECT' || target.getAttribute('role') === 'combobox'
}

function isArrowControlTarget(target: HTMLElement | null): boolean {
  if (!target) return false
  if (isSelectOrComboboxTarget(target)) return true
  if (target.tagName === 'INPUT' && (target as HTMLInputElement).type?.toLowerCase() === 'range') {
    return true
  }
  const role = target.getAttribute('role')
  return role === 'slider' || role === 'tab' || target.closest('[data-arrow-keys]') !== null
}

export function App({ recovery }: { recovery: RefObject<DraftStatus> }) {
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const shortcutFocus = useRef<HTMLElement | null>(null)
  const [capabilities, setCapabilities] = useState<EngineCapabilities | null>(null)
  const [presets, setPresets] = useState<SavedPreset[]>([])

  const [clip, setClip] = useState<ImportedClip | null>(null)
  const [poster, setPoster] = useState<HTMLImageElement | null>(null)
  const preparingRef = useRef<string | null>(null)
  const mixEditedRef = useRef(false)
  const sourceEditedRef = useRef(false)
  const [importProgress, setImportProgress] = useState<JobProgress | null>(null)
  const [importError, setImportError] = useState<{ path: string; message: string } | null>(null)

  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('layout')
  const [replacement, setReplacement] = useState<SpeechChange | null>(null)
  const [autoCaptions, setAutoCaptions] = useState(readAutoCaptions)
  const changeAutoCaptions = useCallback((enabled: boolean) => {
    setAutoCaptions(enabled)
    try {
      window.localStorage.setItem(AUTO_CAPTIONS_KEY, enabled ? 'on' : 'off')
    } catch {
      // The preference still applies until the app closes.
    }
  }, [])
  const [activeModelId, setActiveModelId] = useState<WhisperModelId>('small-q5_1')
  // Set when a new transcription replaced hand-edited text (Ctrl+Z brings it back)
  const [replacedEditsNote, setReplacedEditsNote] = useState(false)
  const [pendingOpenClipPath, setPendingOpenClipPath] = useState<string | null>(null)
  const [droppedFiles, setDroppedFiles] = useState<{ path: string; skipped: number } | null>(null)
  const [isDraggingOverEditor, setIsDraggingOverEditor] = useState(false)
  const [hasEditsSinceExport, setHasEditsSinceExport] = useState(false)
  const hasEditsRef = useRef(hasEditsSinceExport)
  hasEditsRef.current = hasEditsSinceExport
  const [shorts, setShorts] = useState(firstShort)
  const [shortsOpen, setShortsOpen] = useState(false)
  const [excludedShorts, setExcludedShorts] = useState(new Set<string>())
  const [queueBusy, setQueueBusy] = useState(false)
  const multiple = shorts.before.length + shorts.after.length > 0
  const [draftStatus, setDraftStatus] = useState<DraftStatus>(null)
  useLayoutEffect(() => {
    recovery.current = clip ? draftStatus : null
  }, [clip, draftStatus, recovery])
  const saveId = useRef(0)
  const failedDraftKey = useRef<string | null>(null)
  const hasDraft = useRef(false)
  const [sessionKey, setSessionKey] = useState<string | null>(null)
  const sessionKeyRef = useRef<string | null>(null)
  sessionKeyRef.current = sessionKey
  const savedSessionRef = useRef<{
    key: string
    json: string
    parts: SessionParts
  } | null>(null)
  const activeExportJobIdRef = useRef<string | null>(null)

  const [modelDownloadProgress, setModelDownloadProgress] = useState<JobProgress | null>(null)
  const [modelDownloadError, setModelDownloadError] = useState<string | null>(null)
  const [transcribeProgress, setTranscribeProgress] = useState<JobProgress | null>(null)
  const [transcribeError, setTranscribeError] = useState<string | null>(null)

  const [history, setHistory] = useState<HistoryStack<EditorSnapshot>>(() =>
    createHistory({
      audioMix: [],
      captionSourceIndex: 0,
      captionLanguage: 'auto',
      layout: getDefaultLayout('full'),
      trim: { startSec: 0, endSec: 30 },
      captions: null,
      captionStyle: loadLastCaptionStyle('full')
    })
  )
  const [liveSnapshot, setLiveSnapshot] = useState<EditorSnapshot>(history.present)
  const { audioMix, captionSourceIndex, captionLanguage } = liveSnapshot
  const otherHistories = useRef(new Map<string, HistoryStack<EditorSnapshot>>())
  const [expanded, setExpanded] = useState(false)
  const [exportSettings, setExportSettings] = useState<ExportSettings>(() => ({
    fps: 60,
    bitrateMbps: 16,
    outputDir: loadSavedOutputDir()
  }))

  const [hasDraggedCrop, setHasDraggedCrop] = useState(false)
  // The layout restored from the last clip with the same resolution (null when none was found)
  const [restoredFramingLayout, setRestoredFramingLayout] = useState<LayoutConfig | null>(null)
  const [presetLayout, setPresetLayout] = useState<LayoutConfig | null>(null)
  // The layout produced by camera detection (null when none was found for this clip)
  const [facecamLayout, setFacecamLayout] = useState<LayoutConfig | null>(null)
  // Pending box-search (handcam) suggestion waiting for the user to apply or dismiss
  const [suggestedCamera, setSuggestedCamera] = useState<FacecamDetection | null>(null)
  const [facecamStatus, setFacecamStatus] = useState<FacecamStatus>('idle')
  const facecamSearchRef = useRef<string | null>(null)
  const [selectedHudId, setSelectedHudId] = useState<string | null>(null)
  const lastSeenLayoutRef = useRef<LayoutConfig | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [playQueued, setPlayQueued] = useState(false)
  const playbackClock = useMemo(() => new PlaybackClock(), [])
  const [videoReloadNonce, setVideoReloadNonce] = useState(0)

  const [exportProgress, setExportProgress] = useState<JobProgress | null>(null)
  const [exportSource, setExportSource] = useState<{ fileName: string; shortId: string; length: string; captions: string }>()
  const [exportResult, setExportResult] = useState<ExportResult | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const [pendingCaptionsChoice, setPendingCaptionsChoice] = useState<{ waiting: boolean } | null>(
    null
  )
  const [pendingStaleCaptionsChoice, setPendingStaleCaptionsChoice] = useState<{
    rangeLabel: string | null
    hasManualEdits: boolean
  } | null>(null)

  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const audioStemRefs = useRef<Map<number, HTMLAudioElement>>(new Map())
  // Each media element can only be attached to a Web Audio source once.
  const stemBindings = useMemo(() => {
    const bindings = new Map<number, (el: HTMLAudioElement | null) => void>()
    for (const key of Object.keys(clip?.previewAudioUrls ?? {})) {
      const index = Number(key)
      bindings.set(index, (el) => {
        if (el) audioStemRefs.current.set(index, el)
        else {
          releasePreviewAudio(audioStemRefs.current.get(index))
          audioStemRefs.current.delete(index)
        }
      })
    }
    return bindings
  }, [clip?.previewAudioUrls])
  const keepEditingBtnRef = useRef<HTMLButtonElement | null>(null)
  const pendingResumeRef = useRef<{ timeSec: number; autoplay: boolean } | null>(null)
  const pendingSeekSecRef = useRef<number | null>(null)
  const recoveryCountRef = useRef(0)
  const scrubResumeRef = useRef(false)
  const [soloTrack, setSoloTrack] = useState<number | null>(null)
  const previewMix = useMemo(
    () => previewAudioMix(audioMix, soloTrack),
    [audioMix, soloTrack]
  )
  const audioMixRef = useRef(previewMix)
  audioMixRef.current = previewMix

  const hasMultiTrackPreview = Boolean(
    clip &&
      clip.metadata.audioTracks.length >= 2 &&
      clip.previewAudioUrls &&
      clip.metadata.audioTracks.every((t) => Boolean(clip.previewAudioUrls?.[t.audioIndex]))
  )
  const hasMultiTrackPreviewRef = useRef(hasMultiTrackPreview)
  hasMultiTrackPreviewRef.current = hasMultiTrackPreview

  const displayedWaveform = useMemo(
    () =>
      computeMixedWaveform(
        clip?.waveformsByTrack,
        previewMix,
        clip?.waveform ?? []
      ),
    [clip?.waveformsByTrack, clip?.waveform, previewMix]
  )

  const syncMultiTrackAudio = useCallback(
    (action: 'play' | 'pause' | 'seek' | 'drift' | 'mix', targetSec?: number) => {
      if (!hasMultiTrackPreviewRef.current) return
      const vid = videoRef.current
      const refTime =
        targetSec ?? (vid && Number.isFinite(vid.currentTime) ? vid.currentTime : playbackClock.get())

      for (const [audioIndex, el] of audioStemRefs.current) {
        const entry = audioMixRef.current.find((m) => m.audioIndex === audioIndex)
        const enabled = entry ? entry.enabled : true
        const gain = entry ? entry.gain : 1
        el.muted = !enabled
        setPreviewGain(el, gain)

        if (action === 'pause') {
          if (!el.paused) el.pause()
          continue
        }
        if (action === 'seek') {
          if (el.readyState >= 1 && Number.isFinite(refTime)) {
            const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : refTime
            el.currentTime = Math.max(0, Math.min(refTime, maxDur))
          }
          continue
        }
        if (action === 'play') {
          if (el.readyState >= 1 && Math.abs(el.currentTime - refTime) > 0.08) {
            const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : refTime
            el.currentTime = Math.max(0, Math.min(refTime, maxDur))
          }
          if (enabled) {
            el.play().catch(() => {})
          } else if (!el.paused) {
            el.pause()
          }
          continue
        }
        if (action === 'drift' || action === 'mix') {
          if (!vid || vid.paused || vid.ended) {
            if (!el.paused) el.pause()
            continue
          }
          if (!enabled) {
            if (!el.paused) el.pause()
            continue
          }
          if (el.readyState >= 1 && Math.abs(el.currentTime - refTime) > 0.12) {
            const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : refTime
            el.currentTime = Math.max(0, Math.min(refTime, maxDur))
          }
          if (el.paused) {
            el.play().catch(() => {})
          }
        }
      }
    },
    [playbackClock]
  )

  useEffect(() => {
    const vid = videoRef.current
    if (!vid) return
    if (hasMultiTrackPreview) {
      vid.muted = true
      syncMultiTrackAudio('mix')
    } else if (audioMix.length >= 1) {
      const first = audioMix[0]
      vid.muted = !first.enabled
      setPreviewGain(vid, first.gain)
    } else {
      vid.muted = false
      setPreviewGain(vid, 1)
    }
  }, [audioMix, previewMix, hasMultiTrackPreview, clip, videoReloadNonce, syncMultiTrackAudio])

  const canTranscribe = Boolean(clip?.metadata.audioTracks.length && capabilities?.whisperFound &&
    capabilities.installedModels.length)
  const trimOutsideTranscript = Boolean(liveSnapshot.captions && !transcribeProgress &&
    !modelDownloadProgress && !coversTrim(liveSnapshot.captions, liveSnapshot.trim))

  // Live state refs so async callbacks & confirmations never read stale closures
  const activeClipIdRef = useRef<string | null>(null)
  const activeImportJobIdRef = useRef<string | null>(null)
  const activeTranscribeJobIdRef = useRef<string | null>(null)
  const dragDepthRef = useRef(0)
  const capabilitiesRef = useRef<EngineCapabilities | null>(null)
  capabilitiesRef.current = capabilities
  const clipRef = useRef<ImportedClip | null>(null)
  clipRef.current = clip
  const liveSnapshotRef = useRef<EditorSnapshot>(liveSnapshot)
  liveSnapshotRef.current = liveSnapshot
  const activeModelIdRef = useRef(activeModelId)
  activeModelIdRef.current = activeModelId

  const [isCheckingEngine, setIsCheckingEngine] = useState(false)
  const engineRecheckCountRef = useRef(0)
  const refreshCapabilities = useCallback(async (): Promise<EngineCapabilities | null> => {
    setIsCheckingEngine(true)
    try {
      const caps = await window.clip2short.getCapabilities()
      setCapabilities(caps)
      return caps
    } catch {
      return null
    } finally {
      setIsCheckingEngine(false)
    }
  }, [])

  // If the FFmpeg license check or an encoder probe couldn't finish (typically antivirus scanning
  // fresh binaries on first launch), quietly re-check a few times instead of blocking the session.
  useEffect(() => {
    if (!capabilities?.ffmpegFound) return
    const incomplete =
      capabilities.lgplStatus === 'unknown' || Boolean(capabilities.encoderProbeIncomplete)
    if (!incomplete || engineRecheckCountRef.current >= 6) return
    const timer = window.setTimeout(() => {
      engineRecheckCountRef.current += 1
      void refreshCapabilities()
    }, 4000)
    return () => window.clearTimeout(timer)
  }, [capabilities, refreshCapabilities])

  const setVideoNode = useCallback((el: HTMLVideoElement | null) => {
    if (videoRef.current && videoRef.current !== el) {
      releasePreviewAudio(videoRef.current)
    }
    videoRef.current = el
    setVideoEl(el)
  }, [])

  useEffect(() => {
    void refreshCapabilities().then((caps) => {
      if (
        caps &&
        caps.installedModels.includes('large-v3-turbo-q5_0') &&
        !caps.installedModels.includes('small-q5_1')
      ) {
        setActiveModelId('large-v3-turbo-q5_0')
      }
    })
    window.clip2short.listPresets().then(setPresets).catch(() => {})

    const offProgress = window.clip2short.onProgress((p) => {
      if (p.kind === 'import') {
        if (p.jobId === activeImportJobIdRef.current) {
          setImportProgress((prev) => ({
            jobId: p.jobId, kind: p.kind, stage: p.stage, etaSec: p.etaSec,
            percent: Math.max(p.percent, prev?.jobId === p.jobId ? prev.percent : 0)
          }))
        }
      } else if (p.kind === 'export') {
        if (p.jobId === activeExportJobIdRef.current) setExportProgress(p)
      } else if (p.kind === 'model-download') setModelDownloadProgress(p)
      else if (p.kind === 'transcribe') {
        if (p.jobId === activeTranscribeJobIdRef.current) {
          setTranscribeProgress(p)
        }
      }
    })

    return () => {
      offProgress()
    }
  }, [])

  const commitSnapshot = useCallback((next: EditorSnapshot) => {
    setLiveSnapshot(next)
    setHistory((prev) => pushHistory(prev, next))
    setHasEditsSinceExport(true)
    setPendingStaleCaptionsChoice(null)
    setReplacedEditsNote(false)
  }, [])

  const restoreHistory = useCallback((next: HistoryStack<EditorSnapshot>) => {
    if (next === history) return
    const restored = next.present
    if (clip && restored.captionSourceIndex !== history.present.captionSourceIndex) {
      rememberSource(clip.id, restored.captionSourceIndex)
      sourceEditedRef.current = true
    }
    if (restored.captions && capabilitiesRef.current?.installedModels.includes(restored.captions.modelId)) {
      setActiveModelId(restored.captions.modelId)
    }
    setHistory(next)
    setLiveSnapshot(restored)
    setHasEditsSinceExport(true)
    setReplacedEditsNote(false)
    setPendingStaleCaptionsChoice(null)
  }, [clip, history])

  const handleUndo = useCallback(() => restoreHistory(undoHistory(history)), [history, restoreHistory])
  const handleRedo = useCallback(() => restoreHistory(redoHistory(history)), [history, restoreHistory])

  // Remember every committed layout change (crop drags, mode, sliders, undo/redo) per source
  // resolution, so the next clip from the same capture setup opens already framed.
  const committedLayout = history.present.layout
  useEffect(() => {
    if (!clip) return
    if (committedLayout === lastSeenLayoutRef.current) return
    lastSeenLayoutRef.current = committedLayout
    saveRememberedFraming(
      getResolutionKey(clip.metadata.width, clip.metadata.height),
      committedLayout
    )
  }, [clip, committedLayout])

  const sessionParts: SessionParts = {
    shorts,
    snapshot: history.present,
    fps: exportSettings.fps,
    bitrateMbps: exportSettings.bitrateMbps
  }
  const libraryRefreshRef = useRef<() => void>(() => {})
  const sessionPartsRef = useRef(sessionParts)
  sessionPartsRef.current = sessionParts

  const saveDraft = useCallback(async (key: string, source: ImportedClip, parts: SessionParts) => {
    const id = ++saveId.current
    if (hasEditsRef.current) hasDraft.current = true
    if (hasDraft.current) setDraftStatus('saving')
    const rev = await window.clip2short
      .saveClipSession(key, toSession(source, parts), hasEditsRef.current)
      .catch(() => false as const)
    if (id === saveId.current && (sessionKeyRef.current === key || failedDraftKey.current === key)) {
      setDraftStatus(rev === false ? 'failed' : hasDraft.current ? 'saved' : null)
      failedDraftKey.current = rev === false ? key : null
      if (rev === false) {
        setSessionKey(null)
      } else if (!sessionKeyRef.current) {
        // A retry can finish after the next edit. Let autosave catch up from this revision.
        savedSessionRef.current = { key, json: JSON.stringify(parts), parts }
        setSessionKey(key)
      }
    }
    return rev
  }, [])

  // Send every committed edit immediately so the desktop process can finish it on close.
  useEffect(() => {
    if (!clip || !sessionKey) return
    const saved = savedSessionRef.current
    if (
      saved &&
      saved.key === sessionKey &&
      saved.parts.shorts === shorts &&
      saved.parts.snapshot === sessionParts.snapshot &&
      saved.parts.fps === sessionParts.fps &&
      saved.parts.bitrateMbps === sessionParts.bitrateMbps
    ) {
      return
    }
    const json = JSON.stringify(sessionParts)
    if (!saved || saved.key !== sessionKey) {
      savedSessionRef.current = { key: sessionKey, json, parts: sessionParts }
      return
    }
    if (saved.json === json) {
      savedSessionRef.current = { key: sessionKey, json, parts: sessionParts }
      return
    }
    savedSessionRef.current = { key: sessionKey, json, parts: sessionParts }
    void saveDraft(sessionKey, clip, sessionParts)
    // sessionParts is rebuilt every render from exactly these values
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    clip,
    sessionKey,
    saveDraft,
    shorts,
    history.present,
    exportSettings.fps,
    exportSettings.bitrateMbps
  ])

  const runExportNow = useCallback(
    async ({ includeCaptions: useCaptions }: { includeCaptions: boolean }) => {
      if (!clip?.proxyUrl || exportProgress) return
      const jobId = crypto.randomUUID()
      activeExportJobIdRef.current = jobId
      const docForExport = liveSnapshot.captions
      setExportSource({
        fileName: clip.metadata.fileName, shortId: shorts.id,
        length: formatCompactDuration(outputDuration(liveSnapshot.trim)),
        captions: useCaptions ? captionSummary(liveSnapshot, false) : 'Captions off'
      })
      setPendingCaptionsChoice(null)
      setPendingStaleCaptionsChoice(null)
      setExportError(null)
      setExportResult(null)
      setExportProgress({
        jobId,
        kind: 'export',
        stage:
          useCaptions && liveSnapshot.captionStyle.enabled && docForExport
            ? 'Encoding Short with captions…'
            : 'Encoding 1080×1920 Short…',
        percent: 2,
        etaSec: null
      })

      const exportedKey = sessionKeyRef.current
      const exportedParts = sessionPartsRef.current
      const skippedCaptions = !useCaptions && liveSnapshot.captionStyle.enabled
      try {
        // Fixed now: edits made while this export runs belong to a later revision
        let exportedRev: number | undefined
        if (exportedKey && !skippedCaptions) {
          // Saved here, and noted so the autosave doesn't write the same state as a newer revision
          savedSessionRef.current = {
            key: exportedKey,
            json: JSON.stringify(exportedParts),
            parts: exportedParts
          }
          const rev = await saveDraft(exportedKey, clip, exportedParts)
          if (rev !== false) exportedRev = rev
        }
        // Cancelled while saving
        if (activeExportJobIdRef.current !== jobId) return
        const res = await window.clip2short.exportShort(
          {
            shortName: exportName(shorts.name, multiple),
            clip: clip.metadata,
            layout: liveSnapshot.layout,
            trim: liveSnapshot.trim,
            audioMix,
            settings: exportSettings,
            captions:
              useCaptions && docForExport && liveSnapshot.captionStyle.enabled
                ? { doc: docForExport, style: liveSnapshot.captionStyle }
                : undefined
          },
          jobId
        )
        setExportResult(res)
        // Changes made while this export ran are still unexported
        if (clipRef.current === clip && !multiple && !skippedCaptions &&
            JSON.stringify(sessionPartsRef.current) === JSON.stringify(exportedParts)) {
          setHasEditsSinceExport(false)
        }
        if (!multiple && exportedKey && exportedRev !== undefined) {
          await window.clip2short.markClipExported(exportedKey, exportedRev).catch(() => {})
          libraryRefreshRef.current()
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (!msg.includes('CANCELLED')) {
          setExportError(exportProblem(msg))
        }
      } finally {
        activeExportJobIdRef.current = null
        setExportProgress(null)
      }
    },
    [clip, exportProgress, liveSnapshot, audioMix, exportSettings, saveDraft, multiple, shorts.name, shorts.id]
  )

  const requestImportFileRef = useRef<((filePath: string) => void) | null>(null)

  const startTranscription = useCallback(
    async (params: {
      targetClip: ImportedClip
      audioIndex: number
      modelId: WhisperModelId
      language: CaptionLanguage
      trimRange: TrimRange
      isManualRerun?: boolean
    }) => {
      const { targetClip, audioIndex, modelId, language, trimRange, isManualRerun } = params
      if (!targetClip.proxyUrl || targetClip.metadata.audioTracks.length === 0) return

      // Cancel any previous in-flight transcription
      if (activeTranscribeJobIdRef.current) {
        window.clip2short.cancelJob(activeTranscribeJobIdRef.current).catch(() => {})
      }

      const jobId = crypto.randomUUID()
      activeTranscribeJobIdRef.current = jobId
      setTranscribeError(null)
      setTranscribeProgress({
        jobId,
        kind: 'transcribe',
        stage: 'Extracting speech track…',
        percent: 4,
        etaSec: null
      })

      const originalCaptions = liveSnapshotRef.current.captions
      const audioTrack = targetClip.metadata.audioTracks.find((t) => t.audioIndex === audioIndex)

      try {
        const doc = await window.clip2short.transcribeClip(
          {
            clipId: targetClip.id,
            filePath: targetClip.metadata.filePath,
            durationSec: targetClip.metadata.durationSec,
            audioIndex,
            modelId,
            language,
            trimRange,
            videoStartTimeSec: targetClip.metadata.videoStartTimeSec,
            audioStartTimeSec: audioTrack?.startTimeSec
          },
          jobId
        )

        // Drop stale results if user switched clips or kicked off a newer transcription
        if (
          activeClipIdRef.current !== targetClip.id ||
          activeTranscribeJobIdRef.current !== jobId
        ) {
          return
        }

        // A result started before the latest edit must not replace the user's new text.
        const latest = liveSnapshotRef.current
        const current = latest.captions
        const superseded = isManualRerun
          ? current !== originalCaptions
          : current?.edited || latest.captionSourceIndex !== audioIndex || latest.captionLanguage !== language
        if (superseded) {
          setPendingCaptionsChoice(null)
          return
        }

        setPendingStaleCaptionsChoice(null)
        setActiveModelId(modelId)

        if (isManualRerun) {
          if (audioIndex !== latest.captionSourceIndex) rememberSource(targetClip.id, audioIndex)
          commitSnapshot({ ...latest, captions: doc, captionSourceIndex: audioIndex, captionLanguage: language })
          setReplacedEditsNote(Boolean(current?.edited))
        } else {
          // Backfill only entries that used the same speech settings.
          setLiveSnapshot((prev) => ({ ...prev, captions: doc }))
          setHistory(prev => mapHistory(prev, snap =>
            snap === prev.present || (!snap.captions && snap.captionSourceIndex === audioIndex && snap.captionLanguage === language)
              ? { ...snap, captions: doc } : snap))
        }
      } catch (err) {
        if (activeTranscribeJobIdRef.current !== jobId) return
        const msg = err instanceof Error ? err.message : String(err)
        if (!msg.includes('CANCELLED')) {
          setTranscribeError(msg)
        }
        setPendingCaptionsChoice(null)
      } finally {
        if (activeTranscribeJobIdRef.current === jobId) {
          activeTranscribeJobIdRef.current = null
          setTranscribeProgress(null)
        }
      }
    },
    [commitSnapshot]
  )

  const searchFacecam = useCallback(async (target: ImportedClip) => {
    const search = crypto.randomUUID()
    if (facecamSearchRef.current) {
      window.clip2short.cancelFacecam(facecamSearchRef.current).catch(() => {})
    }
    facecamSearchRef.current = search
    setSuggestedCamera(null)
    setFacecamStatus('searching')
    const { width, height, durationSec } = target.metadata
    const result = await window.clip2short
      .detectFacecam(search, {
        proxyPath: target.proxyPath,
        durationSec,
        sourceWidth: width,
        sourceHeight: height
      })
      .catch(() => ({ status: 'none' as const }))
    // Drop the answer if another search started or another clip was opened meanwhile
    if (search !== facecamSearchRef.current || activeClipIdRef.current !== target.id) return null
    facecamSearchRef.current = null
    setFacecamStatus(result.status === 'none' ? 'none' : 'idle')
    return result.status === 'found' ? result.facecam : null
  }, [])

  /**
   * Frames a freshly opened clip around its camera. Bordered face detections replace the untouched
   * default layout silently without adding an undo step; box-only (handcam) matches stay a
   * suggestion for the user to accept until validated on unseen real footage.
   */
  const autoFrameFacecam = useCallback(
    async (target: ImportedClip, defaultLayout: LayoutConfig) => {
      const found = await searchFacecam(target)
      // Nobody asked for this search, so a miss stays silent
      if (!found) {
        if (activeClipIdRef.current === target.id) {
          setFacecamStatus((prev) => (prev === 'none' ? 'idle' : prev))
        }
        return
      }
      if (liveSnapshotRef.current.layout !== defaultLayout) return
      if (found.source === 'box' || !found.hasBorder) {
        setSuggestedCamera(found)
        setFacecamStatus('suggested')
        return
      }
      const { width, height } = target.metadata
      const framed = applyFacecam(defaultLayout, found, width, height)
      const swap = (snap: EditorSnapshot): EditorSnapshot =>
        snap.layout === defaultLayout ? withLayout(snap, framed) : snap
      lastSeenLayoutRef.current = framed
      setFacecamLayout(framed)
      setLiveSnapshot(swap)
      setHistory((prev) => mapHistory(prev, swap))
    },
    [searchFacecam]
  )

  const handleFindFacecam = useCallback(async () => {
    const target = clipRef.current
    if (!target?.proxyPath) return
    const previousLayout = liveSnapshotRef.current.layout
    const found = await searchFacecam(target)
    if (!found || liveSnapshotRef.current.layout !== previousLayout) return
    const snap = liveSnapshotRef.current
    if (layoutShowsCam(snap.layout) && rectIou(snap.layout.camBox ?? snap.layout.facecamRect, found.rect) > 0.95) {
      setFacecamStatus('same')
      return
    }
    if (found.source === 'box' || !found.hasBorder) {
      setSuggestedCamera(found)
      setFacecamStatus('suggested')
      return
    }
    const { width, height } = target.metadata
    const framed = applyFacecam(snap.layout, found, width, height)
    setFacecamLayout(framed)
    commitSnapshot(withLayout(snap, framed))
  }, [searchFacecam, commitSnapshot])

  const handleApplySuggestedCamera = useCallback(() => {
    const target = clipRef.current
    if (!target || !suggestedCamera) return
    const snap = liveSnapshotRef.current
    const { width, height } = target.metadata
    const framed = applyFacecam(snap.layout, suggestedCamera, width, height)
    setSuggestedCamera(null)
    setFacecamStatus('idle')
    setFacecamLayout(framed)
    commitSnapshot(withLayout(snap, framed))
  }, [suggestedCamera, commitSnapshot])

  const handleDismissSuggestedCamera = useCallback(() => {
    setSuggestedCamera(null)
    setFacecamStatus((prev) => (prev === 'suggested' || prev === 'same' ? 'idle' : prev))
  }, [])

  const clearPreparingClip = useCallback(() => {
    preparingRef.current = null
    setPlayQueued(false)
    activeClipIdRef.current = null
    setPoster(null)
    setClip(null)
    setHistory((h) => createHistory(h.present))
    setExpanded(false)
    setSessionKey(null)
    setIsPlaying(false)
    setHasEditsSinceExport(false)
    window.clip2short.setOpenClip(null)
  }, [])

  const handleImportFile = useCallback(
    async (filePath: string, draftKey?: string, onMismatch?: () => void) => {
      // Cancel any superseded in-flight import and transcription immediately so rapid clip swaps never pile up
      if (activeImportJobIdRef.current) {
        if (preparingRef.current) clearPreparingClip()
        window.clip2short.cancelJob(activeImportJobIdRef.current).catch(() => {})
      }
      if (activeTranscribeJobIdRef.current) {
        window.clip2short.cancelJob(activeTranscribeJobIdRef.current).catch(() => {})
        activeTranscribeJobIdRef.current = null
        setTranscribeProgress(null)
      }

      const jobId = crypto.randomUUID()
      activeImportJobIdRef.current = jobId
      setPendingCaptionsChoice(null)
      setPendingStaleCaptionsChoice(null)
      setReplacedEditsNote(false)
      setReplacement(null)
      setPendingOpenClipPath(null)
      setImportError(null)
      setTranscribeError(null)
      setExportResult(null)
      setExportError(null)
      setImportProgress({
        jobId,
        kind: 'import',
        stage: 'Inspecting clip…',
        percent: 5,
        etaSec: null
      })

      const initialize = async (imported: ImportedClip, image: HTMLImageElement | null) => {
        const libraryClip = await window.clip2short
          .openLibraryClip(filePath, imported.metadata.durationSec, draftKey)
          .catch(() => null)
        if (activeImportJobIdRef.current !== jobId) return
        const session = libraryClip
          ? sanitizeSession(libraryClip.session, filePath, { sourceFps: imported.metadata.fps })
          : null
        if (draftKey !== undefined && !session) {
          if (image) void window.clip2short.cancelJob(jobId).catch(() => {})
          onMismatch?.()
          return
        }
        const { parts, framing } = buildInitialState(imported, presets, {
          session,
          captionLanguage,
          autoCaptions
        })
        const initialSnapshot = parts.snapshot
        const initialLayout = initialSnapshot.layout
        const initialTrim = initialSnapshot.trim
        const remembered = speechSources().find(([key]) => key === imported.id)?.[1]
        const hasChoice = remembered !== undefined &&
          imported.metadata.audioTracks.some((track) => track.audioIndex === remembered)
        if (!session && hasChoice) initialSnapshot.captionSourceIndex = remembered

        activeClipIdRef.current = imported.id
        lastSeenLayoutRef.current = initialLayout
        setRestoredFramingLayout(framing === 'remembered' ? initialLayout : null)
        setPresetLayout(framing === 'preset' ? initialLayout : null)
        otherHistories.current.clear()
        setExcludedShorts(new Set())
        setShorts(session?.shorts ?? firstShort())
        savedSessionRef.current = null
        saveId.current++
        failedDraftKey.current = null
        hasDraft.current = libraryClip?.edited === true
        setDraftStatus(!libraryClip ? 'failed' : hasDraft.current ? 'saved' : null)
        setSessionKey(libraryClip?.key ?? null)
        window.clip2short.setOpenClip(imported.id)
        if (facecamSearchRef.current) {
          window.clip2short.cancelFacecam(facecamSearchRef.current).catch(() => {})
          facecamSearchRef.current = null
        }
        setFacecamLayout(null)
        setSuggestedCamera(null)
        setSelectedHudId(null)
        setFacecamStatus('idle')
        preparingRef.current = image ? jobId : null
        mixEditedRef.current = false
        sourceEditedRef.current = hasChoice
        setSoloTrack(null)
        setPoster(image)
        setClip(imported)
        setHistory(createHistory(initialSnapshot))
        setLiveSnapshot(initialSnapshot)
        setExpanded(false)
        setHasEditsSinceExport(false)
        setExportSettings((prev) => ({
          ...prev,
          fps: parts.fps,
          bitrateMbps: parts.bitrateMbps
        }))
        setPlayQueued(false)
        pendingResumeRef.current = initialTrim.startSec > 0
          ? { timeSec: initialTrim.startSec, autoplay: false }
          : null
        pendingSeekSecRef.current = null
        recoveryCountRef.current = 0
        scrubResumeRef.current = false
        setVideoReloadNonce(0)
        playbackClock.set(initialTrim.startSec)
        setIsPlaying(false)
        void loadCaptionFontStylesheets()

        return { parts, framing, session }
      }

      let opening: ReturnType<typeof initialize> | undefined
      let finished = false
      const unsubscribe = window.clip2short.onProgress((progress) => {
        const picture = progress.poster
        if (!picture || progress.jobId !== jobId || activeImportJobIdRef.current !== jobId) return
        const image = new Image()
        image.src = `data:image/jpeg;base64,${picture.jpegBase64}`
        void image.decode().then(() => {
          if (finished || opening || activeImportJobIdRef.current !== jobId) return
          opening = initialize({
            id: picture.id, metadata: picture.metadata, proxyPath: '', proxyUrl: '', waveform: []
          }, image)
          void opening.catch(() => {})
        }).catch(() => {})
      })

      try {
        const imported = await window.clip2short.importClip(filePath, jobId)
        finished = true
        if (activeImportJobIdRef.current !== jobId) return
        const initial = await (opening ?? initialize(imported, null))
        if (!initial || activeImportJobIdRef.current !== jobId) return
        const { parts, framing, session } = initial
        const initialLayout = parts.snapshot.layout
        const mounted = opening && clipRef.current?.id === imported.id && !clipRef.current.proxyUrl
        const snapshot = mounted ? liveSnapshotRef.current : parts.snapshot
        let recommendedSource = snapshot.captionSourceIndex
        const { captionLanguage: language, trim } = snapshot
        const model = mounted && activeModelIdRef.current !== activeModelId
          ? activeModelIdRef.current
          : parts.snapshot.captions?.modelId ?? activeModelId
        if (opening) {
          preparingRef.current = null
          setClip(imported)
          if (!session && !sourceEditedRef.current && imported.recommendedCaptionAudioIndex != null) {
            recommendedSource = imported.recommendedCaptionAudioIndex
            const update = (snap: EditorSnapshot) => ({ ...snap, captionSourceIndex: recommendedSource })
            setLiveSnapshot(update)
            setHistory((h) => mapHistory(h, update))
          }
          const mix = imported.recommendedAudioMix
          if (!session && !mixEditedRef.current && mix?.length) {
            const update = (snap: EditorSnapshot) => ({ ...snap, audioMix: mix })
            setLiveSnapshot(update)
            setHistory((h) => mapHistory(h, update))
          }
        }
        if (framing === 'default' && (!mounted || liveSnapshotRef.current.layout === initialLayout)) {
          void autoFrameFacecam(imported, initialLayout)
        }

        // Auto-transcribe in background whenever Whisper + a model are ready
        const caps = capabilitiesRef.current
        if (caps?.whisperFound && caps.installedModels.length > 0 && imported.metadata.audioTracks.length > 0) {
          const chosenModel = caps.installedModels.includes(model)
            ? model
            : caps.installedModels[0]
          setActiveModelId(chosenModel)
          if (!snapshot.captionStyle.enabled) return
          if (
            session &&
            canReuseTranscript(session, {
              modelId: chosenModel,
              language,
              audioIndex: recommendedSource
            })
          ) {
            return
          }
          void startTranscription({
            targetClip: imported,
            audioIndex: recommendedSource,
            modelId: chosenModel,
            language,
            trimRange: trim,
            isManualRerun: false
          })
        }
      } catch (err) {
        if (activeImportJobIdRef.current !== jobId) return
        const msg = err instanceof Error ? err.message : String(err)
        if (preparingRef.current === jobId) clearPreparingClip()
        if (!msg.includes('CANCELLED')) {
          void window.clip2short.logError('import', msg).catch(() => {})
          if (draftKey !== undefined) onMismatch?.()
          else setImportError({ path: filePath, message: importProblem(msg) })
        }
      } finally {
        finished = true
        unsubscribe()
        if (activeImportJobIdRef.current === jobId) {
          activeImportJobIdRef.current = null
          setImportProgress(null)
        }
      }
    },
    [presets, autoCaptions, activeModelId, captionLanguage, startTranscription, autoFrameFacecam, playbackClock, clearPreparingClip]
  )

  const handleCancelJob = useCallback((jobId: string) => {
    window.clip2short.cancelJob(jobId).catch(() => {})
    // An export still saving the clip must not start after being cancelled
    if (jobId === activeExportJobIdRef.current) activeExportJobIdRef.current = null
    if (jobId === activeImportJobIdRef.current) {
      if (preparingRef.current === jobId) clearPreparingClip()
      activeImportJobIdRef.current = null
      setImportProgress(null)
    }
    if (jobId === activeTranscribeJobIdRef.current) {
      activeTranscribeJobIdRef.current = null
      setTranscribeProgress(null)
      setPendingCaptionsChoice(null)
    }
  }, [clearPreparingClip])

  const handleDownloadModel = useCallback(
    async (modelId: WhisperModelId) => {
      if (modelDownloadProgress) return
      const targetId = clipRef.current?.id
      const original = liveSnapshotRef.current.captions
      const jobId = crypto.randomUUID()
      setModelDownloadError(null)
      setModelDownloadProgress({
        jobId,
        kind: 'model-download',
        stage: 'Starting model download…',
        percent: 1,
        etaSec: null
      })

      try {
        const freshCaps = await window.clip2short.downloadWhisperModel(modelId, jobId)
        capabilitiesRef.current = freshCaps
        setCapabilities(freshCaps)
        if (!freshCaps.installedModels.includes(activeModelIdRef.current)) setActiveModelId(modelId)

        const curClip = clipRef.current
        const curSnap = liveSnapshotRef.current
        // Playback replaces the still preview with a new object for the same recording.
        if (!curClip || curClip.id !== targetId || curSnap.captions !== original) return
        if (!original) setActiveModelId(modelId)
        if (!curClip.proxyUrl) return // Import starts transcription once playback is ready.
        void startTranscription({
          targetClip: curClip,
          audioIndex: curSnap.captionSourceIndex,
          modelId,
          language: curSnap.captionLanguage,
          trimRange: curSnap.trim,
          isManualRerun: Boolean(curSnap.captions)
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (!msg.includes('CANCELLED')) {
          setModelDownloadError(msg)
        }
      } finally {
        setModelDownloadProgress(null)
      }
    },
    [modelDownloadProgress, startTranscription]
  )

  // Keep the old transcript and its inputs together until a replacement succeeds.
  const retranscribe = useCallback(
    (changes: SpeechChange) => {
      const curClip = clipRef.current
      if (!curClip) return
      if (changes.modelId && !capabilitiesRef.current?.installedModels.includes(changes.modelId)) {
        void handleDownloadModel(changes.modelId)
        return
      }
      const modelId = changes.modelId ?? activeModelIdRef.current
      const curSnap = liveSnapshotRef.current
      const audioIndex = changes.audioIndex ?? curSnap.captionSourceIndex
      const language = changes.language ?? curSnap.captionLanguage
      if (changes.audioIndex !== undefined) sourceEditedRef.current = true
      if (!curSnap.captions) {
        if (changes.audioIndex !== undefined) rememberSource(curClip.id, audioIndex)
        if (changes.modelId) setActiveModelId(modelId)
        if (changes.audioIndex !== undefined || changes.language) {
          commitSnapshot({ ...curSnap, captionSourceIndex: audioIndex, captionLanguage: language })
          if (!curSnap.captionStyle.enabled && changes.audioIndex !== undefined) return
        }
      }
      if (!capabilitiesRef.current?.installedModels.includes(modelId)) return
      void startTranscription({
        targetClip: curClip,
        audioIndex,
        modelId,
        language,
        trimRange: curSnap.trim,
        isManualRerun: Boolean(curSnap.captions)
      })
    },
    [commitSnapshot, handleDownloadModel, startTranscription]
  )

  const requestTranscription = useCallback((changes: SpeechChange) => {
    if (liveSnapshotRef.current.captions?.edited) setReplacement(changes)
    else retranscribe(changes)
  }, [retranscribe])

  const handleSelectModel = useCallback(
    (modelId: WhisperModelId) => {
      if (modelId !== activeModelId) requestTranscription({ modelId })
    },
    [activeModelId, requestTranscription]
  )

  const handleSelectLanguage = useCallback(
    (lang: CaptionLanguage) => {
      if (lang === captionLanguage) return
      requestTranscription({ language: lang })
    },
    [captionLanguage, requestTranscription]
  )

  const handleSelectCaptionSource = useCallback(
    (audioIndex: number) => {
      if (audioIndex === captionSourceIndex) return
      requestTranscription({ audioIndex })
    },
    [captionSourceIndex, requestTranscription]
  )

  const handleRetranscribe = useCallback(() => requestTranscription({}), [requestTranscription])

  const requestImportFile = useCallback(
    (filePath: string, skipped = 0) => {
      if (shortsOpen) return
      setDroppedFiles(skipped > 0 ? { path: filePath, skipped } : null)
      if (clip && hasEditsSinceExport && sessionKeyRef.current === null) {
        setPendingOpenClipPath(filePath)
        return
      }
      void handleImportFile(filePath)
    },
    [clip, hasEditsSinceExport, handleImportFile, shortsOpen]
  )
  requestImportFileRef.current = requestImportFile

  useEffect(() => {
    if (pendingOpenClipPath) {
      keepEditingBtnRef.current?.focus()
    }
  }, [pendingOpenClipPath])

  const library = useLibrary({
    busy: Boolean(shortsOpen || importProgress || transcribeProgress || exportProgress || modelDownloadProgress),
    engineReady: Boolean(capabilities?.ffmpegFound && capabilities.lgplVerified),
    onOpen: requestImportFile
  })

  const refreshLibraryMarks = library.refreshIfVisible
  libraryRefreshRef.current = refreshLibraryMarks
  useEffect(() => {
    refreshLibraryMarks()
  }, [clip?.id, refreshLibraryMarks])

  // Keep the main process informed so closing the window can warn before work is lost
  const isExportRunning = queueBusy || exportProgress !== null
  const updateBlockReason = isExportRunning ? 'Wait for the export to finish.'
    : importProgress ? 'Wait for the recording to open.'
    : transcribeProgress ? 'Wait for captions to finish.'
    : modelDownloadProgress ? 'Wait for the speech model to download.'
    : facecamStatus === 'searching' ? 'Wait for the camera search to finish.'
    : clip && draftStatus === 'saving' ? 'Wait for the draft to finish saving.'
    : clip && hasEditsSinceExport && !sessionKey ? 'Your draft could not be saved. Export your edits before updating.'
    : null
  const updateBlocked = updateBlockReason !== null
  const closeGuardFileName = clip?.metadata.fileName ?? null
  useEffect(() => {
    window.clip2short.setCloseGuard({
      updateBlocked,
      hasUnexportedEdits:
        closeGuardFileName !== null &&
        hasEditsSinceExport &&
        sessionKey === null,
      isExporting: isExportRunning,
      fileName: closeGuardFileName
    })
  }, [closeGuardFileName, hasEditsSinceExport, isExportRunning, sessionKey, updateBlocked])

  const renderLibrary = (variant: 'rail' | 'start'): React.ReactNode => (
    <LibraryPanel
      library={library}
      openPath={clip?.metadata.filePath ?? null}
      variant={variant}
      disabled={
        !capabilities?.ffmpegFound ||
        !capabilities.lgplVerified ||
        importProgress !== null ||
        exportProgress !== null
      }
    />
  )

  const handleOpenDialog = useCallback(async () => {
    const caps = capabilitiesRef.current
    if (!caps || !caps.ffmpegFound || !caps.lgplVerified) return
    const picked = await window.clip2short.openFileDialog()
    if (picked) {
      requestImportFile(picked)
    }
  }, [requestImportFile])

  const handlePickOutputFolder = useCallback(async () => {
    const picked = await window.clip2short.pickOutputFolder(exportSettings.outputDir)
    if (!picked) return
    saveOutputDir(picked)
    setExportSettings((prev) => ({ ...prev, outputDir: picked }))
  }, [exportSettings.outputDir])

  const handleClearOutputFolder = useCallback(() => {
    saveOutputDir(undefined)
    setExportSettings((prev) => ({ ...prev, outputDir: undefined }))
  }, [])

  const handleSelectMode = useCallback(
    (mode: LayoutMode) => {
      if (facecamSearchRef.current) {
        window.clip2short.cancelFacecam(facecamSearchRef.current).catch(() => {})
        facecamSearchRef.current = null
        setFacecamStatus('idle')
      }
      if (!clip || mode === liveSnapshot.layout.mode) return
      const { width, height } = clip.metadata
      const normalized = normalizeLayoutForSource({ ...liveSnapshot.layout, mode }, width, height)
      commitSnapshot(withLayout(liveSnapshot, normalized))
    },
    [clip, liveSnapshot, commitSnapshot]
  )

  const handleLayoutLive = useCallback(
    (nextLayout: LayoutConfig) => {
      if (!clip) return
      const { width, height } = clip.metadata
      const normalized = normalizeLayoutForSource(nextLayout, width, height)
      setLiveSnapshot((prev) => ({ ...prev, layout: normalized }))
    },
    [clip]
  )

  const handleLayoutCommit = useCallback(
    (nextLayout: LayoutConfig) => {
      if (!clip) return
      const { width, height } = clip.metadata
      const normalized = normalizeLayoutForSource(nextLayout, width, height)
      setHasDraggedCrop(true)
      commitSnapshot({ ...liveSnapshot, layout: normalized })
    },
    [clip, liveSnapshot, commitSnapshot]
  )

  const handleResetFraming = useCallback(() => {
    if (!clip) return
    const { width, height } = clip.metadata
    const snap = liveSnapshotRef.current
    const fresh = normalizeLayoutForSource(
      // Reset is about the crop: HUD cutouts stay
      {
        ...getDefaultLayout(snap.layout.mode, width, height),
        hudCutouts: snap.layout.hudCutouts,
        blurStrength: snap.layout.blurStrength,
        wideBlurShowCam: snap.layout.wideBlurShowCam
      },
      width,
      height
    )
    setSuggestedCamera(null)
    setFacecamStatus((prev) => (prev === 'suggested' || prev === 'same' ? 'idle' : prev))
    commitSnapshot({ ...snap, layout: fresh })
  }, [clip, commitSnapshot])

  const handleAddHud = useCallback(() => {
    const snap = liveSnapshotRef.current
    const current = snap.layout.hudCutouts ?? []
    if (current.length >= MAX_HUD_CUTOUTS) return
    const { layout } = snap
    const usesFacecam =
      layout.mode === 'split' ||
      layout.mode === 'pip' ||
      (layout.mode === 'wide-blur' && layout.wideBlurShowCam !== false)
    const cutout = createHudCutout(crypto.randomUUID(), current.length, [
      ...(usesFacecam ? [layout.facecamRect] : []),
      ...current.map((c) => c.source)
    ])
    setSelectedHudId(cutout.id)
    commitSnapshot({ ...snap, layout: { ...snap.layout, hudCutouts: [...current, cutout] } })
  }, [commitSnapshot])

  const handleRemoveHud = useCallback(
    (id: string) => {
      const snap = liveSnapshotRef.current
      const rest = (snap.layout.hudCutouts ?? []).filter((c) => c.id !== id)
      setSelectedHudId(null)
      commitSnapshot({
        ...snap,
        layout: { ...snap.layout, hudCutouts: rest.length > 0 ? rest : undefined }
      })
    },
    [commitSnapshot]
  )

  const handleCaptionStyleLive = useCallback((nextStyle: CaptionStyleConfig) => {
    setLiveSnapshot((prev) => ({ ...prev, captionStyle: nextStyle }))
  }, [])

  const handleCaptionStyleCommit = useCallback(
    (nextStyle: CaptionStyleConfig) => {
      saveLastCaptionStyle(nextStyle, liveSnapshot.layout.mode)
      commitSnapshot({ ...liveSnapshot, captionStyle: nextStyle })
    },
    [liveSnapshot, commitSnapshot]
  )

  const handleEditWord = useCallback(
    (wordId: string, nextText: string) => {
      if (!liveSnapshot.captions) return
      const nextDoc: CaptionDocument = {
        ...liveSnapshot.captions,
        edited: true,
        words: liveSnapshot.captions.words.map((w) =>
          w.id === wordId ? { ...w, text: nextText, confidence: 1 } : w
        )
      }
      commitSnapshot({ ...liveSnapshot, captions: nextDoc })
    },
    [liveSnapshot, commitSnapshot]
  )

  const handleToggleDeleteWord = useCallback(
    (wordId: string, deleted: boolean) => {
      if (!liveSnapshot.captions) return
      const nextDoc: CaptionDocument = {
        ...liveSnapshot.captions,
        edited: true,
        words: liveSnapshot.captions.words.map((w) => (w.id === wordId ? { ...w, deleted } : w))
      }
      commitSnapshot({ ...liveSnapshot, captions: nextDoc })
    },
    [liveSnapshot, commitSnapshot]
  )

  const handleMergeWordWithNext = useCallback(
    (wordId: string) => {
      if (!liveSnapshot.captions) return
      const mergedWords = mergeCaptionWordWithNext(liveSnapshot.captions.words, wordId)
      if (!mergedWords) return
      const nextDoc: CaptionDocument = {
        ...liveSnapshot.captions,
        edited: true,
        words: mergedWords
      }
      commitSnapshot({ ...liveSnapshot, captions: nextDoc })
    },
    [liveSnapshot, commitSnapshot]
  )

  const handleSplitWord = useCallback(
    (wordId: string, splitInputText?: string, cursorIndex?: number): string | null => {
      if (!liveSnapshot.captions) return null
      const res = splitCaptionWord(liveSnapshot.captions.words, wordId, splitInputText, cursorIndex)
      if (!res) return null
      const nextDoc: CaptionDocument = {
        ...liveSnapshot.captions,
        edited: true,
        words: res.words
      }
      commitSnapshot({ ...liveSnapshot, captions: nextDoc })
      return res.insertedIds[0] ?? null
    },
    [liveSnapshot, commitSnapshot]
  )

  const handleSavePreset = useCallback(
    async (name: string) => {
      if (!clip) return
      const preset: SavedPreset = {
        id: `${Date.now()}`,
        name,
        resolutionKey: getResolutionKey(clip.metadata.width, clip.metadata.height),
        layout: liveSnapshot.layout,
        captionStyle: liveSnapshot.captionStyle,
        updatedAt: new Date().toISOString()
      }
      const updated = await window.clip2short.savePreset(preset)
      setPresets(updated)
    },
    [clip, liveSnapshot.layout, liveSnapshot.captionStyle]
  )

  const handleDeletePreset = useCallback(async (id: string) => {
    const updated = await window.clip2short.deletePreset(id)
    setPresets(updated)
  }, [])

  const recoverVideoPlayback = useCallback((targetTimeSec: number, autoplay: boolean) => {
    if (recoveryCountRef.current >= 2) {
      setIsPlaying(false)
      return
    }
    recoveryCountRef.current += 1
    pendingResumeRef.current = {
      timeSec: Number.isFinite(targetTimeSec) ? Math.max(0, targetTimeSec) : 0,
      autoplay
    }
    setIsPlaying(false)
    setVideoReloadNonce((n) => n + 1)
  }, [])

  const safePlay = useCallback(
    (vid: HTMLVideoElement, fallbackTimeSec?: number) => {
      const startAt =
        fallbackTimeSec ??
        (Number.isFinite(vid.currentTime) ? vid.currentTime : playbackClock.get())
      if (vid.error || vid.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) {
        recoverVideoPlayback(startAt, true)
        return
      }
      if (vid.readyState === 0) {
        pendingResumeRef.current = {
          timeSec: Number.isFinite(startAt) ? Math.max(0, startAt) : 0,
          autoplay: true
        }
        return
      }
      const playPromise = vid.play()
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err: unknown) => {
          const name = err instanceof Error ? err.name : ''
          if (name === 'AbortError') return
          setIsPlaying(false)
          recoverVideoPlayback(startAt, true)
        })
      }
    },
    [recoverVideoPlayback, playbackClock]
  )

  const handleTogglePlay = useCallback(() => {
    const vid = videoRef.current
    if (!vid) return
    recoveryCountRef.current = 0
    if (vid.readyState === 0 && !vid.error && vid.networkState !== HTMLMediaElement.NETWORK_NO_SOURCE) {
      const autoplay = !pendingResumeRef.current?.autoplay
      pendingResumeRef.current = { timeSec: playbackClock.get(), autoplay }
      setPlayQueued(autoplay)
      resumePreviewAudio()
      return
    }
    const trim = liveSnapshotRef.current.trim
    const effectiveEnd =
      Number.isFinite(vid.duration) && vid.duration > 0
        ? Math.min(trim.endSec, vid.duration)
        : trim.endSec

    if (pendingResumeRef.current?.autoplay && vid.paused) {
      pendingResumeRef.current = null
      setPlayQueued(false)
      setIsPlaying(false)
      return
    }

    if (vid.paused || vid.ended) {
      let targetTime = Number.isFinite(vid.currentTime) ? vid.currentTime : playbackClock.get()
      if (vid.ended || targetTime < trim.startSec || targetTime >= effectiveEnd - 0.05) {
        targetTime = trim.startSec
        pendingSeekSecRef.current = null
        if (!vid.error && vid.readyState >= 1) {
          vid.currentTime = targetTime
        }
        playbackClock.set(targetTime)
      }
      safePlay(vid, targetTime)
    } else {
      pendingResumeRef.current = null
      vid.pause()
    }
  }, [safePlay, playbackClock])

  const handlePauseForEdit = useCallback(() => {
    scrubResumeRef.current = false
    if (pendingResumeRef.current) pendingResumeRef.current.autoplay = false
    setPlayQueued(false)
    setIsPlaying(false)
    videoRef.current?.pause()
  }, [])

  const handleScrubStart = useCallback(() => {
    const vid = videoRef.current
    if (!vid) return
    if (!vid.paused && !vid.ended) {
      scrubResumeRef.current = true
      vid.pause()
    } else {
      scrubResumeRef.current = false
    }
  }, [])

  const handleScrubEnd = useCallback(() => {
    const vid = videoRef.current
    if (vid && pendingSeekSecRef.current !== null && !vid.seeking && vid.readyState >= 1) {
      const target = pendingSeekSecRef.current
      pendingSeekSecRef.current = null
      vid.currentTime = target
      syncMultiTrackAudio('seek', target)
    }
    if (!scrubResumeRef.current) return
    scrubResumeRef.current = false
    if (!vid) return
    recoveryCountRef.current = 0
    safePlay(vid)
  }, [safePlay, syncMultiTrackAudio])

  const [previewCut, setPreviewCut] = useState<SpeechRange>()
  const stopJoin = useCallback(() => {
    handlePauseForEdit()
    setPreviewCut(undefined)
  }, [handlePauseForEdit])

  const previewJoin = useCallback((cut: SpeechRange) => {
    const vid = videoRef.current
    if (!vid) return
    const { startSec } = joinPreview(liveSnapshotRef.current.trim, cut)
    handlePauseForEdit()
    pendingSeekSecRef.current = null
    setPreviewCut(cut)
    vid.currentTime = startSec
    playbackClock.set(startSec)
    syncMultiTrackAudio('seek', startSec)
    safePlay(vid, startSec)
  }, [handlePauseForEdit, playbackClock, safePlay, syncMultiTrackAudio])

  const previewTrim = useMemo(
    () => previewCut ? joinPreview(liveSnapshot.trim, previewCut) : liveSnapshot.trim,
    [liveSnapshot.trim, previewCut]
  )

  // Media timeupdate events can be several frames apart. Check for cuts on each display refresh.
  useEffect(() => {
    const trim = previewTrim
    if (!videoEl || !trim.pauses) return
    let frame = 0
    const check = () => {
      if (!videoEl.seeking && videoEl.readyState >= 1) {
        const time = videoEl.currentTime
        if (previewCut && time >= trim.endSec) {
          stopJoin()
          return
        }
        const target = skipPause(trim, time)
        if (target !== time) {
          syncMultiTrackAudio('pause')
          videoEl.currentTime = target
          syncMultiTrackAudio('seek', target)
          playbackClock.set(target)
        }
      }
      if (isPlaying) frame = requestAnimationFrame(check)
    }
    check()
    return () => cancelAnimationFrame(frame)
  }, [previewTrim, videoEl, isPlaying, playbackClock, syncMultiTrackAudio, previewCut, stopJoin])

  const handleSeek = useCallback(
    (sec: number) => {
      const vid = videoRef.current
      if (!vid || !Number.isFinite(sec)) return
      const maxDur =
        Number.isFinite(vid.duration) && vid.duration > 0
          ? vid.duration
          : (clipRef.current?.metadata.durationSec ?? sec)
      const clamped = skipPause(liveSnapshotRef.current.trim, Math.max(0, Math.min(sec, maxDur)))
      playbackClock.set(clamped)
      if (vid.error) {
        pendingSeekSecRef.current = null
        recoverVideoPlayback(clamped, false)
        return
      }
      if (pendingResumeRef.current) pendingResumeRef.current.timeSec = clamped
      if (vid.readyState >= 1) {
        // Coalesce rapid scrub seeks while Chromium is mid-decode so decoder work never piles up
        if (vid.seeking) {
          pendingSeekSecRef.current = clamped
        } else {
          pendingSeekSecRef.current = null
          vid.currentTime = clamped
          syncMultiTrackAudio('seek', clamped)
        }
      } else {
        pendingResumeRef.current = {
          timeSec: clamped,
          autoplay: pendingResumeRef.current?.autoplay ?? false
        }
      }
    },
    [recoverVideoPlayback, syncMultiTrackAudio, playbackClock]
  )

  const handleStepFrame = useCallback(
    (deltaFrames: number) => {
      const vid = videoRef.current
      if (!vid || !clip) return
      scrubResumeRef.current = false
      handlePauseForEdit()
      const rate = clip.metadata.fps
      const time = pendingSeekSecRef.current ?? (vid.readyState ? vid.currentTime : playbackClock.get())
      const next = stepFrame(time, deltaFrames, rate)
      handleSeek(skipPause(liveSnapshotRef.current.trim, next, deltaFrames < 0 ? stepFrame(0, 1, rate) : 0))
    },
    [clip, handleSeek, playbackClock, handlePauseForEdit]
  )

  const handleExport = useCallback(() => {
    if (!clip?.proxyUrl || exportProgress) return
    if (transcribeProgress && liveSnapshot.captionStyle.enabled) {
      setExportResult(null)
      setExportError(null)
      setPendingCaptionsChoice({ waiting: false })
      return
    }
    if (captionExportIssue(liveSnapshot, canTranscribe)) {
      const range = liveSnapshot.captions?.transcribedRange
      setExportResult(null)
      setExportError(null)
      setPendingStaleCaptionsChoice({
        rangeLabel: range ? `${formatCompactDuration(range.startSec)}–${formatCompactDuration(range.endSec)}` : null,
        hasManualEdits: Boolean(liveSnapshot.captions?.edited)
      })
      return
    }
    void runExportNow({ includeCaptions: true })
  }, [
    clip,
    exportProgress,
    transcribeProgress,
    canTranscribe,
    liveSnapshot,
    runExportNow
  ])

  // Recheck the latest trim after the transcript has committed. The selection can
  // change while a queued export is waiting for speech recognition.
  useEffect(() => {
    if (transcribeProgress || !pendingCaptionsChoice) return
    setPendingCaptionsChoice(null)
    if (pendingCaptionsChoice.waiting && liveSnapshot.captionStyle.enabled && liveSnapshot.captions) {
      handleExport()
    }
  }, [transcribeProgress, pendingCaptionsChoice, liveSnapshot, handleExport])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (shortcutsOpen || shortsOpen || replacement || e.isComposing) return
      const target = e.target as HTMLElement | null
      const ctrl = e.ctrlKey || e.metaKey
      if (target?.closest?.('[data-pause-controls]') && !ctrl) return

      // Let active text inputs handle Escape (e.g. cancelling inline transcript word edit) and typing first
      if (isTextEntryTarget(target) && !(target?.hasAttribute('data-trim-time') && e.key === '?')) {
        if (ctrl && e.key.toLowerCase() === 'o' && !pendingOpenClipPath) {
          e.preventDefault()
          handleOpenDialog()
        }
        return
      }

      if (e.key === '?' && !ctrl && !e.altKey && !pendingOpenClipPath && !isSelectOrComboboxTarget(target)) {
        e.preventDefault()
        if (!e.repeat) {
          shortcutFocus.current = document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null
          setShortcutsOpen(true)
        }
        return
      }

      if (e.key === 'Escape' && !isSelectOrComboboxTarget(target)) {
        if (pendingOpenClipPath) {
          e.preventDefault()
          setPendingOpenClipPath(null)
          return
        }
        if (pendingStaleCaptionsChoice || pendingCaptionsChoice) {
          e.preventDefault()
          setPendingStaleCaptionsChoice(null)
          setPendingCaptionsChoice(null)
          return
        }
        if (expanded) {
          e.preventDefault()
          setExpanded(false)
          return
        }
      }

      if (e.key === 'Escape' && selectedHudId && !isSelectOrComboboxTarget(target)) {
        e.preventDefault()
        setSelectedHudId(null)
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
        return
      }

      // Block editor shortcuts while the destructive replace-clip confirmation is visible
      if (pendingOpenClipPath) return

      if (ctrl && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        handleOpenDialog()
        return
      }

      if (ctrl && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) handleRedo()
        else handleUndo()
        return
      }
      if (ctrl && e.key.toLowerCase() === 'e' && clip) {
        e.preventDefault()
        handleExport()
        return
      }
      if (!clip) return

      if (e.code === 'Space' && target?.closest(
        'button, a[href], input, summary, [role="button"], [role="switch"], [role="checkbox"], [role="radio"], [role="tab"]'
      )) return
      if (e.code === 'Space' && !isSelectOrComboboxTarget(target)) {
        e.preventDefault()
        e.stopPropagation()
        if (!e.repeat) {
          handleTogglePlay()
        }
        return
      }

      if (isSelectOrComboboxTarget(target)) return

      const lower = e.key.toLowerCase()
      const nowSec = pendingSeekSecRef.current ?? (videoRef.current?.readyState ? videoRef.current.currentTime : playbackClock.get())
      if (lower === 'k') {
        e.preventDefault()
        handlePauseForEdit()
      } else if (lower === 'j') {
        e.preventDefault()
        handleSeek(nowSec - 2)
      } else if (lower === 'l') {
        e.preventDefault()
        handleSeek(nowSec + 2)
      } else if (e.key === 'ArrowLeft') {
        if (isArrowControlTarget(target)) return
        e.preventDefault()
        if (e.shiftKey) handleSeek(nowSec - 1)
        else handleStepFrame(-1)
      } else if (e.key === 'ArrowRight') {
        if (isArrowControlTarget(target)) return
        e.preventDefault()
        if (e.shiftKey) handleSeek(nowSec + 1)
        else handleStepFrame(1)
      } else if (lower === 'i') {
        e.preventDefault()
        const snap = liveSnapshotRef.current
        const next = clampTrimRange(nowSec, snap.trim.endSec, clip.metadata.durationSec)
        commitSnapshot({ ...snap, trim: retrim(snap.trim, next) })
      } else if (lower === 'o') {
        e.preventDefault()
        const snap = liveSnapshotRef.current
        const next = clampTrimRange(snap.trim.startSec, nowSec, clip.metadata.durationSec)
        commitSnapshot({ ...snap, trim: retrim(snap.trim, next) })
      }
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [
    clip,
    shortcutsOpen,
    shortsOpen,
    expanded,
    pendingOpenClipPath,
    replacement,
    pendingCaptionsChoice,
    pendingStaleCaptionsChoice,
    selectedHudId,
    handleOpenDialog,
    handleUndo,
    handleRedo,
    handleExport,
    handleTogglePlay,
    handlePauseForEdit,
    handleSeek,
    handleStepFrame,
    commitSnapshot,
    playbackClock
  ])

  useEffect(() => {
    const offOpen = window.clip2short.onOpenClipPath((filePath) => {
      requestImportFileRef.current?.(filePath)
    })
    return () => offOpen()
  }, [])

  const handleGlobalDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!clip) return
    if (!Array.from(e.dataTransfer.types).includes('Files')) return
    e.preventDefault()
    dragDepthRef.current += 1
    if (!isDraggingOverEditor) setIsDraggingOverEditor(true)
  }

  const handleGlobalDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!clip) return
    e.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) {
      setIsDraggingOverEditor(false)
    }
  }

  const handleGlobalDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!clip) return
    e.preventDefault()
    dragDepthRef.current = 0
    setIsDraggingOverEditor(false)
    const caps = capabilitiesRef.current
    if (!caps || !caps.ffmpegFound || !caps.lgplVerified) return
    const file = e.dataTransfer.files?.[0]
    if (!file) return
    const path = window.clip2short.getPathForFile(file)
    if (path) requestImportFile(path, e.dataTransfer.files.length - 1)
  }

  const handleToggleExpanded = useCallback(() => {
    setExpanded((prev) => !prev)
  }, [])
  const handleClearSelectedHud = useCallback(() => setSelectedHudId(null), [])
  const handleCropLiveChange = useCallback(
    (next: LayoutConfig) => {
      if (next.facecamRect !== liveSnapshotRef.current.layout.facecamRect) handleDismissSuggestedCamera()
      handleLayoutLive(next)
    },
    [handleDismissSuggestedCamera, handleLayoutLive]
  )
  const handleCaptionPosLive = useCallback(
    (positionY: number) => {
      handleCaptionStyleLive({ ...liveSnapshotRef.current.captionStyle, positionY })
    },
    [handleCaptionStyleLive]
  )
  const handleCaptionPosCommit = useCallback(
    (positionY: number) => {
      handleCaptionStyleCommit({ ...liveSnapshotRef.current.captionStyle, positionY })
    },
    [handleCaptionStyleCommit]
  )
  const handleAudioMixLive = useCallback((next: AudioMixEntry[]) => {
    mixEditedRef.current = true
    setLiveSnapshot((prev) => ({ ...prev, audioMix: next }))
  }, [])
  const handleAudioMixChange = useCallback(
    (next: AudioMixEntry[]) => {
      const before = sessionPartsRef.current.snapshot.audioMix
      if (
        next.some(
          (track, i) => track.enabled !== before[i]?.enabled || track.gain !== before[i]?.gain
        )
      ) {
        mixEditedRef.current = true
        commitSnapshot({ ...liveSnapshotRef.current, audioMix: next })
      }
    },
    [commitSnapshot]
  )
  const handleTrimLiveChange = useCallback((trim: TrimRange) => {
    setLiveSnapshot((prev) => ({ ...prev, trim: retrim(history.present.trim, trim) }))
  }, [history.present.trim])
  const handleTrimCommit = useCallback(
    (trim: TrimRange) => {
      commitSnapshot({ ...liveSnapshotRef.current, trim: retrim(history.present.trim, trim) })
    },
    [commitSnapshot, history.present.trim]
  )
  const handleApplyPreset = useCallback(
    (preset: SavedPreset) => {
      const curClip = clipRef.current
      if (!curClip) return
      const snap = liveSnapshotRef.current
      const normalizedLayout = normalizeLayoutForSource(
        {
          ...preset.layout,
          hudCutouts: sanitizeHudCutouts(preset.layout.hudCutouts)
        },
        curClip.metadata.width,
        curClip.metadata.height
      )
      const nextStyle = preset.captionStyle
        ? { ...sanitizeCaptionStyle(preset.captionStyle, normalizedLayout.mode), enabled: snap.captionStyle.enabled }
        : snap.captionStyle
      setPresetLayout(normalizedLayout)
      if (preset.captionStyle) {
        saveLastCaptionStyle(nextStyle, normalizedLayout.mode)
      }
      setSuggestedCamera(null)
      setFacecamStatus((prev) => (prev === 'suggested' || prev === 'same' ? 'idle' : prev))
      commitSnapshot({
        ...snap,
        layout: normalizedLayout,
        captionStyle: nextStyle
      })
    },
    [commitSnapshot]
  )

  const sourceAspect = clip ? clip.metadata.width / Math.max(1, clip.metadata.height) : 0
  const pendingFileName = pendingOpenClipPath
    ? (pendingOpenClipPath.split(/[\\/]/).pop() ?? pendingOpenClipPath)
    : null

  return (
    <Tooltip.Provider delay={350}>
      <div
        onDragEnter={handleGlobalDragEnter}
        onDragOver={(e) => {
          if (clip) e.preventDefault()
        }}
        onDragLeave={handleGlobalDragLeave}
        onDrop={handleGlobalDrop}
        className="relative flex h-dvh w-full flex-col overflow-hidden bg-[var(--surface-base)] text-[var(--text-primary)]"
      >
        {replacement && (
          <Dialog.Root open onOpenChange={open => { if (!open) setReplacement(null) }}>
            <Dialog.Portal>
              <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/55" />
              <Dialog.Popup className="fixed left-1/2 top-1/2 z-50 w-96 -translate-x-1/2 -translate-y-1/2 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-base)] p-4 text-[13px] text-[var(--text-primary)]">
                <Dialog.Title className="text-[15px] font-semibold">Replace edited captions?</Dialog.Title>
                <Dialog.Description className="mt-2 text-pretty leading-5 text-[var(--text-secondary)]">
                  {replacement.audioIndex !== undefined ? 'Changing the speech track'
                    : replacement.language ? 'Changing the language'
                    : replacement.modelId ? 'Switching models' : 'Transcribing again'} will replace
                  the words you edited in this Short. You can undo this with Ctrl+Z.
                </Dialog.Description>
                <div className="mt-4 flex justify-end gap-2">
                  <Dialog.Close className="h-8 rounded px-2 hover:bg-[var(--surface-hover)]">Keep edits</Dialog.Close>
                  <button type="button" className="h-8 rounded border border-[var(--border-strong)] bg-[var(--surface-raised)] px-3 font-medium hover:bg-[var(--surface-hover)]"
                    onClick={() => { setReplacement(null); retranscribe(replacement) }}>
                    Replace captions
                  </button>
                </div>
              </Dialog.Popup>
            </Dialog.Portal>
          </Dialog.Root>
        )}
        {shortsOpen && clip && (
          <ShortsDialog
            clip={clip.metadata}
            outputDir={exportSettings.outputDir}
            onPickFolder={handlePickOutputFolder}
            onClearFolder={handleClearOutputFolder}
            active={shorts.before.length}
            rows={listShorts(shorts, toEdit(sessionParts))}
            canTranscribe={canTranscribe}
            unchecked={excludedShorts}
            setUnchecked={setExcludedShorts}
            onReviewCaptions={() => setInspectorTab('captions')}
            fresh={() => {
              const edit = toEdit(buildInitialState(clip, presets, { session: null, captionLanguage, autoCaptions }).parts)
              edit.captionSourceIndex = captionSourceIndex
              edit.captions = matchingTranscript(listShorts(shorts, toEdit(sessionParts)), edit, activeModelId)
              return edit
            }}
            onClose={() => setShortsOpen(false)}
            onBusy={setQueueBusy}
            onComplete={async () => {
              if (!sessionKey) return
              const rev = await saveDraft(sessionKey, clip, sessionParts)
              if (rev !== false) {
                setHasEditsSinceExport(false)
                await window.clip2short.markClipExported(sessionKey, rev).catch(() => {})
                libraryRefreshRef.current()
              }
            }}
            onChange={(rows, index, edited, isFresh) => {
              const next = selectShort(rows, index)
              const { fps, bitrateMbps, ...edit } = rows[index].edit
              const restored = switchShortHistory(otherHistories.current, rows, shorts.id, history, next.id, edit)
              setShorts(next)
              if (edited) setHasEditsSinceExport(true)
              if (next.id === shorts.id) return
              const snapshot = restored.present
              if (snapshot.captions && capabilities?.installedModels.includes(snapshot.captions.modelId)) {
                setActiveModelId(snapshot.captions.modelId)
              }
              setExportSettings(prev => ({ ...prev, fps, bitrateMbps }))
              setHistory(restored)
              liveSnapshotRef.current = snapshot
              setLiveSnapshot(snapshot)
              setSoloTrack(null)
              setSelectedHudId(null)
              setRestoredFramingLayout(null)
              setFacecamLayout(null)
              setSuggestedCamera(null)
              setFacecamStatus('idle')
              setReplacedEditsNote(false)
              setTranscribeError(null)
              setPendingStaleCaptionsChoice(null)
              setPendingCaptionsChoice(null)
              setExportResult(null)
              setExportError(null)
              handleSeek(snapshot.trim.startSec)
              if (isFresh && canTranscribe && snapshot.captionStyle.enabled && !snapshot.captions) {
                void startTranscription({
                  targetClip: clip,
                  audioIndex: snapshot.captionSourceIndex,
                  modelId: activeModelId,
                  language: snapshot.captionLanguage,
                  trimRange: snapshot.trim,
                  isManualRerun: false
                })
              }
            }}
          />
        )}
        <ShortcutReference
          open={shortcutsOpen}
          onClose={() => setShortcutsOpen(false)}
          returnFocus={shortcutFocus}
        />
        <TitleBar
          updateBlocked={updateBlockReason}
          shortName={shorts.name}
          shortCount={1 + shorts.before.length + shorts.after.length}
          shortsDisabled={Boolean(importProgress || transcribeProgress || modelDownloadProgress ||
            facecamStatus === 'searching' || exportProgress)}
          onShorts={() => {
            handlePauseForEdit()
            setPreviewCut(undefined)
            setShortsOpen(true)
          }}
          onShortcuts={(event) => {
            shortcutFocus.current = event.currentTarget
            setShortcutsOpen(true)
          }}
          draftStatus={clip ? draftStatus : null}
          fileName={clip?.metadata.fileName ?? null}
          canUndo={history.past.length > 0}
          canRedo={history.future.length > 0}
          details={clip ? {
            source: clip.metadata.filePath, dir: exportSettings.outputDir, name: exportName(shorts.name, multiple),
            length: formatCompactDuration(outputDuration(liveSnapshot.trim)),
            captions: transcribeProgress && liveSnapshot.captionStyle.enabled
              ? 'Generating captions…' : captionSummary(liveSnapshot, canTranscribe),
            onPickFolder: handlePickOutputFolder, onClearFolder: handleClearOutputFolder
          } : undefined}
          canExport={Boolean(clip?.proxyUrl)}
          isExporting={isExportRunning}
          onOpenClip={handleOpenDialog}
          homeBlocked={importProgress || isExportRunning || transcribeProgress || modelDownloadProgress || draftStatus === 'saving'
            ? 'Wait for the current job to finish.'
            : hasEditsSinceExport && !sessionKey ? 'Retry saving or export your edits before leaving.' : null}
          onHome={() => {
            handlePauseForEdit()
            if (facecamSearchRef.current) {
              void window.clip2short.cancelFacecam(facecamSearchRef.current).catch(() => {})
              facecamSearchRef.current = null
            }
            setFacecamStatus('idle')
            setPendingOpenClipPath(null)
            setPendingCaptionsChoice(null)
            setPendingStaleCaptionsChoice(null)
            setDroppedFiles(null)
            setImportError(null)
            setExportResult(null)
            setExportError(null)
            setPreviewCut(undefined)
            setSelectedHudId(null)
            clearPreparingClip()
          }}
          onRetrySave={clip && failedDraftKey.current ? () => {
            const key = failedDraftKey.current
            if (key) void saveDraft(key, clip, sessionPartsRef.current)
          } : undefined}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onExport={handleExport}
        />

        {/* Offscreen proxy <video> (kept at non-zero opacity so Chromium never suspends decoding) */}
        {clip && (
          <video
            key={`${clip.id}:${videoReloadNonce}`}
            ref={setVideoNode}
            src={!clip.proxyUrl ? undefined : videoReloadNonce > 0 ? `${clip.proxyUrl}?r=${videoReloadNonce}` : clip.proxyUrl}
            aria-hidden="true"
            muted={hasMultiTrackPreview}
            crossOrigin="anonymous"
            playsInline
            preload="auto"
            className="pointer-events-none fixed left-0 top-0 -z-10 size-1 opacity-[0.001]"
            onLoadedMetadata={(e) => {
              const pending = pendingResumeRef.current
              if (!pending) return
              const vid = e.currentTarget
              const maxDur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : pending.timeSec
              const clamped = Math.max(0, Math.min(pending.timeSec, maxDur))
              vid.currentTime = clamped
              syncMultiTrackAudio('seek', clamped)
              playbackClock.set(clamped)
            }}
            onCanPlay={(e) => {
              setPoster(null)
              setPlayQueued(false)
              const pending = pendingResumeRef.current
              if (!pending) return
              pendingResumeRef.current = null
              const vid = e.currentTarget
              const maxDur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : pending.timeSec
              const clamped = Math.max(0, Math.min(pending.timeSec, maxDur))
              if (Math.abs(vid.currentTime - clamped) > 0.05) {
                vid.currentTime = clamped
                syncMultiTrackAudio('seek', clamped)
                playbackClock.set(clamped)
              }
              if (pending.autoplay) {
                safePlay(vid, clamped)
              }
            }}
            onPlay={(e) => {
              resumePreviewAudio()
              setIsPlaying(true)
              syncMultiTrackAudio('play', e.currentTarget.currentTime)
            }}
            onPlaying={(e) => {
              setIsPlaying(true)
              recoveryCountRef.current = 0
              syncMultiTrackAudio('play', e.currentTarget.currentTime)
            }}
            onPause={() => {
              setIsPlaying(false)
              syncMultiTrackAudio('pause')
            }}
            onWaiting={() => {
              syncMultiTrackAudio('pause')
            }}
            onSeeked={(e) => {
              const vid = e.currentTarget
              const queued = pendingSeekSecRef.current
              if (queued !== null) {
                pendingSeekSecRef.current = null
                if (Math.abs(vid.currentTime - queued) > 0.004 && vid.readyState >= 1) {
                  vid.currentTime = queued
                  syncMultiTrackAudio('seek', queued)
                  return
                }
              }
              syncMultiTrackAudio('seek', vid.currentTime)
              if (!vid.paused && (previewCut || liveSnapshotRef.current.trim.pauses)) {
                syncMultiTrackAudio('play', vid.currentTime)
              }
            }}
            onEnded={(e) => {
              if (previewCut) return stopJoin()
              const vid = e.currentTarget
              if (scrubResumeRef.current) {
                setIsPlaying(false)
                syncMultiTrackAudio('pause')
                return
              }
              const trim = liveSnapshotRef.current.trim
              pendingSeekSecRef.current = null
              vid.currentTime = trim.startSec
              syncMultiTrackAudio('seek', trim.startSec)
              playbackClock.set(trim.startSec)
              safePlay(vid, trim.startSec)
            }}
            onError={(e) => {
              const vid = e.currentTarget
              const wasPlaying = !vid.paused
              pendingSeekSecRef.current = null
              setIsPlaying(false)
              syncMultiTrackAudio('pause')
              recoverVideoPlayback(playbackClock.get(), wasPlaying)
            }}
            onTimeUpdate={(e) => {
              const vid = e.currentTarget
              const t = vid.currentTime
              playbackClock.set(t)
              const trim = liveSnapshotRef.current.trim
              if (previewCut && t >= previewTrim.endSec) return stopJoin()
              if (!vid.paused && t >= trim.endSec) {
                pendingSeekSecRef.current = null
                vid.currentTime = trim.startSec
                syncMultiTrackAudio('seek', trim.startSec)
                playbackClock.set(trim.startSec)
              } else {
                syncMultiTrackAudio('drift', t)
              }
            }}
          />
        )}

        {/* Synced per-track audio stems for multi-track OBS preview */}
        {hasMultiTrackPreview &&
          clip?.previewAudioUrls &&
          Object.entries(clip.previewAudioUrls).map(([idxStr, audioUrl]) => {
            const audioIndex = Number(idxStr)
            return (
              <audio
                key={`${clip.id}:stem:${audioIndex}`}
                ref={stemBindings.get(audioIndex)}
                src={audioUrl}
                crossOrigin="anonymous"
                preload="auto"
                aria-hidden="true"
                className="hidden"
              />
            )
          })}

        {!clip ? (
          <DropZone
            capabilities={capabilities}
            importProgress={importProgress}
            errorMessage={importError?.message ?? null}
            onRetry={() => { if (importError) requestImportFile(importError.path) }}
            onPickFile={handleOpenDialog}
            onDropFile={requestImportFile}
            onLocate={handleImportFile}
            onCancelImport={handleCancelJob}
            onRetryEngineCheck={() => {
              engineRecheckCountRef.current = 0
              void refreshCapabilities()
            }}
            isRetryingEngineCheck={isCheckingEngine}
            libraryPanel={renderLibrary('start')}
            hasLibrary={library.listing.folder !== null}
          />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1">
              <div className={expanded ? 'hidden' : 'contents'}>
                <LayoutRail
                  activeMode={liveSnapshot.layout.mode}
                  sourceAspect={sourceAspect}
                  wideCam={liveSnapshot.layout.wideBlurShowCam !== false}
                  presets={presets}
                  onSelectMode={handleSelectMode}
                  onSavePreset={handleSavePreset}
                  onApplyPreset={handleApplyPreset}
                  onDeletePreset={handleDeletePreset}
                  onRestorePreset={async (preset) => setPresets(await window.clip2short.savePreset(preset))}
                  libraryPanel={renderLibrary('rail')}
                />
              </div>

              <div
                className="preview-stage relative flex min-w-0 flex-1 flex-wrap content-center items-center justify-center bg-[var(--surface-backdrop)] p-4"
                style={{ '--source-aspect': sourceAspect } as React.CSSProperties}
                data-wide-source={sourceAspect >= 4 / 3 || undefined}
              >
                <div className={expanded ? 'contents' : 'preview-pane preview-source min-w-0'}>
                  <div className={expanded ? 'hidden' : 'contents'}>
                    <CropCanvas
                      poster={poster}
                      clipId={clip.id}
                      videoEl={videoEl}
                      paused={expanded}
                      sourceWidth={clip.metadata.width}
                      sourceHeight={clip.metadata.height}
                      layout={liveSnapshot.layout}
                      showHint={!hasDraggedCrop && (layoutShowsCam(liveSnapshot.layout) ||
                        liveSnapshot.layout.gameplayRect.w < 0.999 || liveSnapshot.layout.gameplayRect.h < 0.999)}
                      suggestedCamera={suggestedCamera?.rect ?? null}
                      onLiveChange={handleCropLiveChange}
                      onCommitChange={handleLayoutCommit}
                      selectedHudId={selectedHudId}
                      onSelectHud={setSelectedHudId}
                      onRemoveHud={handleRemoveHud}
                    />
                  </div>
                  <div className="pointer-events-none absolute inset-x-3 bottom-3 z-40 flex flex-col items-start gap-2">
                    {importProgress && (
                      <div className="pointer-events-auto w-full max-w-80 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-raised)] p-3 shadow-lg">
                        <div className="flex items-center justify-between gap-2 text-[12px]">
                          <span className="truncate font-medium text-[var(--text-primary)]">
                            {importProgress.stage}
                          </span>
                          <span className="shrink-0 tabular-nums text-[var(--text-secondary)]">
                            {importProgress.percent}%
                          </span>
                        </div>
                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-base)]">
                          <div
                            className="h-full bg-[var(--accent)]"
                            style={{ width: `${Math.max(4, importProgress.percent)}%` }}
                          />
                        </div>
                        {!clip.proxyUrl && (
                          <p role="status" className="mt-2 text-[12px] text-[var(--text-secondary)]">
                            {playQueued ? 'Playback will start when ready.' : 'Still preview. You can trim and frame your Short now.'}
                          </p>
                        )}
                        <div className="mt-2 flex justify-end gap-3">
                          {playQueued && <button type="button" className="text-[12px] text-[var(--text-primary)]"
                            onClick={handlePauseForEdit}>Cancel playback</button>}
                          <button
                            type="button"
                            onClick={() => handleCancelJob(importProgress.jobId)}
                            className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          >
                            Stop opening
                          </button>
                        </div>
                      </div>
                    )}

                    {importError && !importProgress && (
                      <div role="alert" className="pointer-events-auto flex w-full max-w-80 items-start justify-between gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-raised)] p-3 shadow-lg">
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-[var(--danger)]">
                            Could not open clip
                          </div>
                          <p className="mt-0.5 max-h-28 overflow-y-auto text-pretty text-[12px] text-[var(--text-secondary)] [overflow-wrap:anywhere]">
                            {importError.message}
                          </p>
                          <div className="mt-2 flex gap-3 text-[12px]">
                            <button onClick={() => requestImportFile(importError.path)}>Try again</button>
                            <button onClick={handleOpenDialog}>Choose another clip</button>
                            <button onClick={() => window.clip2short.openErrorLog()}>Open log</button>
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label="Dismiss import error"
                          onClick={() => setImportError(null)}
                          className="inline-flex size-6 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                        >
                          <X className="size-3.5" strokeWidth={1.5} />
                        </button>
                      </div>
                    )}

                    {droppedFiles?.path === clip.metadata.filePath && !importProgress && (
                      <div role="status" className="pointer-events-auto flex w-full max-w-80 items-start gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] p-3 text-[12px]">
                        <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                          Opened {clip.metadata.fileName}. Clip2Short opens one recording at a time.
                          {' '}Skipped {droppedFiles.skipped} other {droppedFiles.skipped === 1 ? 'file' : 'files'}.
                        </p>
                        <button type="button" aria-label="Dismiss skipped files" className="grid size-6 shrink-0 place-items-center rounded hover:bg-[var(--surface-hover)]"
                          onClick={() => setDroppedFiles(null)}><X size={14} /></button>
                      </div>
                    )}

                    {pendingOpenClipPath && (
                      <div
                        role="alertdialog"
                        aria-label="Open another clip?"
                        className="pointer-events-auto w-full max-w-80 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-raised)] p-3 shadow-lg"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[13px] font-medium text-[var(--text-primary)]">
                              Open another clip?
                            </div>
                            <p className="mt-0.5 text-pretty text-[12px] text-[var(--text-secondary)]">
                              Current edits to{' '}
                              <span className="text-[var(--text-primary)] [overflow-wrap:anywhere]">
                                {clip.metadata.fileName}
                              </span>{' '}
                              will be discarded to open{' '}
                              <span className="text-[var(--text-primary)] [overflow-wrap:anywhere]">
                                {pendingFileName}
                              </span>
                              .
                            </p>
                          </div>
                          <button
                            type="button"
                            aria-label="Keep current clip"
                            onClick={() => setPendingOpenClipPath(null)}
                            className="inline-flex size-6 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                          >
                            <X className="size-3.5" strokeWidth={1.5} />
                          </button>
                        </div>
                        <div className="mt-3 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const target = pendingOpenClipPath
                              setPendingOpenClipPath(null)
                              void handleImportFile(target)
                            }}
                            className="pressable inline-flex h-7 flex-1 items-center justify-center rounded border border-[var(--border-strong)] bg-[var(--surface-base)] px-2 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                          >
                            Open new clip
                          </button>
                          <button
                            ref={keepEditingBtnRef}
                            type="button"
                            onClick={() => setPendingOpenClipPath(null)}
                            className="pressable inline-flex h-7 flex-1 items-center justify-center rounded border border-[var(--border-hairline)] bg-transparent px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                          >
                            Keep editing
                          </button>
                        </div>
                      </div>
                    )}

                    <ExportToast
                      key={exportResult?.outputPath}
                      onRetry={exportSource?.shortId === shorts.id ? handleExport : undefined}
                      onPickFolder={handlePickOutputFolder}
                      sourceName={exportSource?.fileName}
                      length={exportSource?.length}
                      captions={exportSource?.captions}
                      progress={exportProgress}
                      result={exportResult}
                      error={exportError}
                      pendingCaptionsChoice={
                        pendingCaptionsChoice && transcribeProgress
                          ? {
                              percent: transcribeProgress.percent,
                              waiting: pendingCaptionsChoice.waiting
                            }
                          : null
                      }
                      pendingStaleCaptionsChoice={pendingStaleCaptionsChoice}
                      onWaitForCaptionsExport={() => {
                        setPendingCaptionsChoice({ waiting: true })
                      }}
                      onExportWithoutCaptions={() => {
                        void runExportNow({ includeCaptions: false })
                      }}
                      onUpdateCaptionsAndExport={() => {
                        const curClip = clipRef.current
                        const curCaps = capabilitiesRef.current
                        const curModel = activeModelIdRef.current
                        const curSnap = liveSnapshotRef.current
                        setPendingStaleCaptionsChoice(null)
                        if (!curClip || !curCaps?.installedModels.includes(curModel)) {
                          setSoloTrack(null)
                          setInspectorTab('captions')
                          return
                        }
                        setPendingCaptionsChoice({ waiting: true })
                        void startTranscription({
                          targetClip: curClip,
                          audioIndex: curSnap.captionSourceIndex,
                          modelId: curModel,
                          language: curSnap.captionLanguage,
                          trimRange: curSnap.trim,
                          isManualRerun: Boolean(curSnap.captions)
                        })
                      }}
                      onExportAnyway={() => {
                        void runExportNow({ includeCaptions: true })
                      }}
                      onCancelPendingChoice={() => {
                        setPendingCaptionsChoice(null)
                        setPendingStaleCaptionsChoice(null)
                      }}
                      onCancel={handleCancelJob}
                      onDismiss={() => {
                        setExportResult(null)
                        setExportError(null)
                      }}
                      onMakeAnother={() => {
                        setExportResult(null)
                        handleOpenDialog()
                      }}
                    />
                  </div>
                </div>

                <VerticalPreview
                  poster={poster}
                  expanded={expanded}
                  onToggleExpanded={handleToggleExpanded}
                  soloName={clip.metadata.audioTracks.find(track => track.audioIndex === soloTrack)?.title}
                  onHearMix={() => setSoloTrack(null)}
                  onBackgroundPointerDown={handleClearSelectedHud}
                  overlay={
                    <>
                      <CamPreviewBox
                        layout={liveSnapshot.layout}
                        sourceWidth={clip.metadata.width}
                        sourceHeight={clip.metadata.height}
                        onLiveChange={handleLayoutLive}
                        onCommitChange={handleLayoutCommit}
                      />
                      <HudPreviewBoxes
                        layout={liveSnapshot.layout}
                        sourceWidth={clip.metadata.width}
                        sourceHeight={clip.metadata.height}
                        selectedId={selectedHudId}
                        onSelect={setSelectedHudId}
                        onLiveChange={handleLayoutLive}
                        onCommitChange={handleLayoutCommit}
                        onRemove={handleRemoveHud}
                      />
                    </>
                  }
                  clipId={clip.id}
                  videoEl={videoEl}
                  sourceWidth={clip.metadata.width}
                  sourceHeight={clip.metadata.height}
                  layout={liveSnapshot.layout}
                  trim={previewTrim}
                  playbackClock={playbackClock}
                  captionDoc={liveSnapshot.captions}
                  captionStyle={liveSnapshot.captionStyle}
                  onCaptionPositionLive={handleCaptionPosLive}
                  onCaptionPositionCommit={handleCaptionPosCommit}
                />
              </div>

              <div className={expanded ? 'hidden' : 'contents'}>
                <Inspector
                  key={shorts.id}
                  preparing={!clip.proxyUrl}
                  activeTab={inspectorTab}
                  onSelectTab={(tab) => {
                    setSoloTrack(null)
                    setInspectorTab(tab)
                  }}
                  layout={liveSnapshot.layout}
                  sourceFps={clip.metadata.fps}
                  audioTracks={clip.metadata.audioTracks}
                  audioAnalysis={clip.audioAnalysis}
                  initialMix={clip.recommendedAudioMix}
                  audioMix={audioMix}
                  soloTrack={soloTrack}
                  onSoloTrack={hasMultiTrackPreview ? setSoloTrack : undefined}
                  autoCaptions={autoCaptions}
                  onAutoCaptionsChange={changeAutoCaptions}
                  captionSourceIndex={captionSourceIndex}
                  captionLanguage={captionLanguage}
                  activeModelId={activeModelId}
                  captionDoc={liveSnapshot.captions}
                  captionStyle={liveSnapshot.captionStyle}
                  replacedEditsNote={replacedEditsNote}
                  trimOutsideTranscript={trimOutsideTranscript}
                  trim={liveSnapshot.trim}
                  playbackClock={playbackClock}
                  isPlaying={isPlaying}
                  exportSettings={exportSettings}
                  capabilities={capabilities}
                  modelDownloadProgress={modelDownloadProgress}
                  modelDownloadError={modelDownloadError}
                  transcribeProgress={transcribeProgress}
                  transcribeError={transcribeError}
                  facecamStatus={facecamStatus}
                  onFindFacecam={handleFindFacecam}
                  onApplySuggestedCam={handleApplySuggestedCamera}
                  onDismissSuggestedCam={handleDismissSuggestedCamera}
                  framingNote={
                    facecamLayout !== null && liveSnapshot.layout === facecamLayout
                      ? 'facecam'
                      : restoredFramingLayout !== null && liveSnapshot.layout === restoredFramingLayout
                        ? 'restored'
                        : liveSnapshot.layout === presetLayout ? 'preset' : null
                  }
                  onResetFraming={handleResetFraming}
                  selectedHudId={selectedHudId}
                  onSelectHud={setSelectedHudId}
                  onAddHud={handleAddHud}
                  onRemoveHud={handleRemoveHud}
                  onLayoutLiveChange={handleLayoutLive}
                  onLayoutCommit={handleLayoutCommit}
                  onAudioMixLive={handleAudioMixLive}
                  onAudioMixChange={handleAudioMixChange}
                  onExportSettingsChange={(next) => {
                    if (next.fps !== exportSettings.fps || next.bitrateMbps !== exportSettings.bitrateMbps) {
                      setHasEditsSinceExport(true)
                    }
                    setExportSettings(next)
                  }}
                  onPickOutputFolder={handlePickOutputFolder}
                  onClearOutputFolder={handleClearOutputFolder}
                  onDownloadModel={modelId => requestTranscription({ modelId })}
                  onCancelJob={handleCancelJob}
                  onSelectModel={handleSelectModel}
                  onSelectLanguage={handleSelectLanguage}
                  onSelectCaptionSource={handleSelectCaptionSource}
                  onRetranscribe={handleRetranscribe}
                  onCaptionStyleLiveChange={handleCaptionStyleLive}
                  onCaptionStyleCommit={handleCaptionStyleCommit}
                  onSeek={handleSeek}
                  onPauseForEdit={handlePauseForEdit}
                  onEditWord={handleEditWord}
                  onToggleDeleteWord={handleToggleDeleteWord}
                  onMergeWordWithNext={handleMergeWordWithNext}
                  onSplitWord={handleSplitWord}
                />
              </div>
            </div>

            <TrimBar
              key={shorts.id}
              fps={clip.metadata.fps}
              previewFps={clip.proxyFps}
              pauseControls={(onSuggestions) => (
                <PauseControls
                  key={shorts.id}
                  onSuggestions={onSuggestions}
                  previewCut={previewCut}
                  onPreview={previewJoin}
                  onStop={stopJoin}
                  clip={clip.metadata}
                  trim={liveSnapshot.trim}
                  words={liveSnapshot.captions?.words}
                  defaultTrack={captionSourceIndex}
                  capabilities={capabilities}
                  preparing={!clip.proxyUrl}
                  onApply={(pauses) => {
                    handlePauseForEdit()
                    const snap = liveSnapshotRef.current
                    commitSnapshot({ ...snap, trim: { ...snap.trim, pauses } })
                  }}
                />
              )}
              durationSec={clip.metadata.durationSec}
              playbackClock={playbackClock}
              videoEl={videoEl}
              isPlaying={isPlaying}
              playQueued={playQueued}
              trim={liveSnapshot.trim}
              waveform={displayedWaveform}
              onTogglePlay={handleTogglePlay}
              onSeek={handleSeek}
              onScrubStart={handleScrubStart}
              onScrubEnd={handleScrubEnd}
              onStepFrame={handleStepFrame}
              onTrimLiveChange={handleTrimLiveChange}
              onTrimCommit={handleTrimCommit}
            />
          </div>
        )}

        {clip && isDraggingOverEditor && (
          <div className="pointer-events-none fixed inset-0 top-[40px] z-50 flex items-center justify-center bg-[var(--surface-backdrop)]/90 p-6">
            <div className="flex flex-col items-center rounded-xl border border-dashed border-[var(--accent)] bg-[var(--surface-base)] px-8 py-6 text-center">
              <Film className="size-6 text-[var(--accent)]" strokeWidth={1.5} />
              <div className="mt-2 text-[15px] font-medium text-[var(--text-primary)]">
                Drop clip to open
              </div>
              <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
                Replaces the current session
              </p>
            </div>
          </div>
        )}
      </div>
    </Tooltip.Provider>
  )
}
