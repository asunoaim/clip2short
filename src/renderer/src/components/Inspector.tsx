import { Activity, memo } from 'react'
import { FileText, FolderOpen, Headphones, Mic, Volume2, VolumeX, X } from 'lucide-react'
import type {
  AudioMixEntry,
  AudioTrackAnalysis,
  AudioTrackInfo,
  CaptionDocument,
  CaptionLanguage,
  CaptionStyleConfig,
  EngineCapabilities,
  ExportSettings,
  JobProgress,
  LayoutConfig,
  TrimRange,
  WhisperModelId
} from '@shared/types'
import { exportFrameRates } from '@shared/types'
import { formatEncoderLabel } from '@shared/ffmpeg-args'
import { MAX_HUD_CUTOUTS } from '@shared/hud'
import { cropDescription } from '../lib/layoutLabels'
import { navigateOptions } from '../lib/editorKeys'
import { cn } from '@renderer/lib/cn'
import type { PlaybackClock } from '@renderer/lib/playbackClock'
import { HairlineSlider } from './HairlineSlider'
import { CaptionsPanel } from './CaptionsPanel'

export type InspectorTab = 'layout' | 'captions' | 'export'
/** 'same': the search found the box that is already framed */
export type FacecamStatus = 'idle' | 'searching' | 'none' | 'suggested' | 'same'

interface InspectorProps {
  activeTab: InspectorTab
  onSelectTab: (tab: InspectorTab) => void
  layout: LayoutConfig
  sourceFps: number
  audioTracks: AudioTrackInfo[]
  audioAnalysis?: AudioTrackAnalysis[]
  initialMix?: AudioMixEntry[]
  audioMix: AudioMixEntry[]
  soloTrack: number | null
  onSoloTrack?: (index: number | null) => void
  captionSourceIndex: number
  captionLanguage: CaptionLanguage
  activeModelId: WhisperModelId
  captionDoc: CaptionDocument | null
  autoCaptions: boolean
  onAutoCaptionsChange: (enabled: boolean) => void
  captionStyle: CaptionStyleConfig
  replacedEditsNote: boolean
  trimOutsideTranscript: boolean
  trim: TrimRange
  playbackClock: PlaybackClock
  isPlaying: boolean
  exportSettings: ExportSettings
  capabilities: EngineCapabilities | null
  modelDownloadProgress: JobProgress | null
  modelDownloadError: string | null
  transcribeProgress: JobProgress | null
  transcribeError: string | null
  facecamStatus: FacecamStatus
  onFindFacecam: () => void
  onApplySuggestedCam: () => void
  onDismissSuggestedCam: () => void
  /** Where the current, still unchanged crop came from (null once the user changes it) */
  framingNote: 'restored' | 'facecam' | 'preset' | null
  onResetFraming: () => void
  selectedHudId: string | null
  onSelectHud: (id: string | null) => void
  onAddHud: () => void
  onRemoveHud: (id: string) => void
  onLayoutLiveChange: (next: LayoutConfig) => void
  onLayoutCommit: (next: LayoutConfig) => void
  onAudioMixLive: (next: AudioMixEntry[]) => void
  onAudioMixChange: (next: AudioMixEntry[]) => void
  onExportSettingsChange: (next: ExportSettings) => void
  onPickOutputFolder: () => void
  onClearOutputFolder: () => void
  onDownloadModel: (modelId: WhisperModelId) => void
  onCancelJob: (jobId: string) => void
  onSelectModel: (modelId: WhisperModelId) => void
  onSelectLanguage: (lang: CaptionLanguage) => void
  onSelectCaptionSource: (audioIndex: number) => void
  preparing: boolean
  onRetranscribe: () => void
  onCaptionStyleLiveChange: (next: CaptionStyleConfig) => void
  onCaptionStyleCommit: (next: CaptionStyleConfig) => void
  onSeek: (sec: number) => void
  onPauseForEdit: () => void
  onEditWord: (wordId: string, nextText: string) => void
  onToggleDeleteWord: (wordId: string, deleted: boolean) => void
  onMergeWordWithNext: (wordId: string) => void
  onSplitWord: (wordId: string, splitInputText?: string, cursorIndex?: number) => string | null
}

function roleBadgeLabel(role?: AudioTrackAnalysis['role']): string | null {
  if (role === 'master') return 'Master Mix'
  if (role === 'mic') return 'Mic'
  if (role === 'game') return 'Game'
  return null
}

function frameRateHint(sourceFps: number, canExport120: boolean): string {
  if (canExport120) {
    const match = sourceFps === 120 ? 'matches' : 'is closest to'
    return `120 fps ${match} the recording. It can take longer to export.`
  }
  if (sourceFps <= 0) return '60 frames per second can show smoother motion if the recording has enough frames.'
  if (sourceFps < 29.5) return 'Both options repeat frames. Choose 30 to repeat fewer.'
  if (sourceFps <= 30.5) return 'At 60 frames per second, most extra frames repeat what you already see at 30.'
  if (sourceFps < 59.5) return 'At 30 frames per second, some frames drop. At 60, some frames repeat.'
  return 'Choose 60 frames per second for smoother motion in fast footage.'
}

function closestFrameRate(sourceFps: number) {
  if (sourceFps <= 0 || sourceFps === 45) return null
  return sourceFps < 45 ? 30 : 60
}

const smallButton =
  'pressable inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded border border-[var(--border-strong)] px-2 text-[12px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'

export const Inspector = memo(function Inspector({
  activeTab,
  onSelectTab,
  layout,
  sourceFps,
  audioTracks,
  audioAnalysis,
  audioMix,
  initialMix,
  soloTrack,
  onSoloTrack,
  captionSourceIndex,
  captionLanguage,
  activeModelId,
  captionDoc,
  autoCaptions,
  onAutoCaptionsChange,
  captionStyle,
  replacedEditsNote,
  trimOutsideTranscript,
  trim,
  playbackClock,
  isPlaying,
  exportSettings,
  capabilities,
  modelDownloadProgress,
  modelDownloadError,
  transcribeProgress,
  transcribeError,
  facecamStatus,
  onFindFacecam,
  onApplySuggestedCam,
  onDismissSuggestedCam,
  framingNote,
  onResetFraming,
  selectedHudId,
  onSelectHud,
  onAddHud,
  onRemoveHud,
  onLayoutLiveChange,
  onLayoutCommit,
  onAudioMixLive,
  onAudioMixChange,
  onExportSettingsChange,
  onPickOutputFolder,
  onClearOutputFolder,
  onDownloadModel,
  onCancelJob,
  onSelectModel,
  onSelectLanguage,
  onSelectCaptionSource,
  preparing,
  onRetranscribe,
  onCaptionStyleLiveChange,
  onCaptionStyleCommit,
  onSeek,
  onPauseForEdit,
  onEditWord,
  onToggleDeleteWord,
  onMergeWordWithNext,
  onSplitWord
}: InspectorProps) {

  const hudCutouts = layout.hudCutouts ?? []
  const usesFacecam =
    layout.mode === 'split' ||
    layout.mode === 'pip' ||
    (layout.mode === 'wide-blur' && layout.wideBlurShowCam !== false)
  const suggesting = facecamStatus === 'suggested'

  const canResetMix = initialMix?.some((item) => {
    const current = audioMix.find(m => m.audioIndex === item.audioIndex)
    return current?.enabled !== item.enabled || current?.gain !== item.gain
  })

  const toggleTrack = (audioIndex: number) => {
    onAudioMixChange(
      audioMix.map((entry) =>
        entry.audioIndex === audioIndex ? { ...entry, enabled: !entry.enabled } : entry
      )
    )
  }

  const updateTrackGain = (audioIndex: number, gain: number, commit = false) => {
    const update = commit ? onAudioMixChange : onAudioMixLive
    update(
      audioMix.map((entry) => (entry.audioIndex === audioIndex ? { ...entry, gain } : entry))
    )
  }

  const bgCaptionProgress = modelDownloadProgress ?? transcribeProgress
  const showCaptionStatus = !bgCaptionProgress && trimOutsideTranscript && captionStyle.enabled
  const frameRates = exportFrameRates(sourceFps)
  const canExport120 = frameRates.includes(120)

  return (
    <aside className="flex w-72 shrink-0 flex-col border-l border-[var(--border-hairline)] bg-[var(--surface-base)] p-3">
      <div
        role="tablist"
        aria-label="Inspector sections"
        onKeyDown={navigateOptions}
        className="mb-3 grid h-8 shrink-0 grid-cols-[auto_1fr_auto] gap-0.5 rounded-md border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] p-0.5"
      >
        <button
          type="button"
          role="tab"
          tabIndex={activeTab === 'layout' ? 0 : -1}
          aria-selected={activeTab === 'layout'}
          onClick={() => onSelectTab('layout')}
          className={cn(
            'rounded px-1 text-[12px] font-medium',
            activeTab === 'layout'
              ? 'bg-[var(--surface-raised)] text-[var(--text-primary)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          )}
        >
          Video and audio
        </button>
        <button
          type="button"
          role="tab"
          tabIndex={activeTab === 'captions' ? 0 : -1}
          aria-selected={activeTab === 'captions'}
          title={showCaptionStatus ? 'Trim extends past transcribed captions' : undefined}
          onClick={() => onSelectTab('captions')}
          className={cn(
            'flex items-center justify-center gap-1.5 rounded px-1 text-[12px] font-medium',
            activeTab === 'captions'
              ? 'bg-[var(--surface-raised)] text-[var(--text-primary)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          )}
        >
          <span>Captions</span>
          {bgCaptionProgress && (
            <span className="rounded bg-[var(--surface-hover)] px-1 text-[11px] tabular-nums text-[var(--text-primary)]">
              {Math.max(0, Math.min(100, Math.round(bgCaptionProgress.percent)))}%
            </span>
          )}
          {showCaptionStatus && (
            <span className="text-[var(--warning)]">Partial</span>
          )}
        </button>
        <button type="button" role="tab" tabIndex={activeTab === 'export' ? 0 : -1}
          aria-selected={activeTab === 'export'} onClick={() => onSelectTab('export')}
          className={cn('rounded px-2 text-[12px] font-medium', activeTab === 'export'
            ? 'bg-[var(--surface-raised)] text-[var(--text-primary)]'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]')}>
          Export
        </button>
      </div>

      <Activity mode={activeTab === 'captions' ? 'visible' : 'hidden'}>
        <CaptionsPanel
          preparing={preparing}
          capabilities={capabilities}
          layoutMode={layout.mode}
          audioTracks={audioTracks}
          audioAnalysis={audioAnalysis}
          captionSourceIndex={captionSourceIndex}
          captionLanguage={captionLanguage}
          activeModelId={activeModelId}
          captionDoc={captionDoc}
          autoCaptions={autoCaptions}
          onAutoCaptionsChange={onAutoCaptionsChange}
          captionStyle={captionStyle}
          replacedEditsNote={replacedEditsNote}
          trimOutsideTranscript={trimOutsideTranscript}
          trim={trim}
          playbackClock={playbackClock}
          isPlaying={isPlaying}
          modelDownloadProgress={modelDownloadProgress}
          modelDownloadError={modelDownloadError}
          transcribeProgress={transcribeProgress}
          transcribeError={transcribeError}
          onDownloadModel={onDownloadModel}
          onCancelJob={onCancelJob}
          onSelectModel={onSelectModel}
          onSelectLanguage={onSelectLanguage}
          onSelectCaptionSource={onSelectCaptionSource}
          onRetranscribe={onRetranscribe}
          onStyleLiveChange={onCaptionStyleLiveChange}
          onStyleCommit={onCaptionStyleCommit}
          onSeek={onSeek}
          onPauseForEdit={onPauseForEdit}
          onEditWord={onEditWord}
          onToggleDeleteWord={onToggleDeleteWord}
          onMergeWordWithNext={onMergeWordWithNext}
          onSplitWord={onSplitWord}
        />
      </Activity>
      {activeTab === 'layout' && (
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden -ml-1 px-1 pb-1 [scrollbar-width:thin]">
          <section>
            <div className="flex items-center justify-between gap-2">
              <h2 className="mr-auto text-[12px] font-medium text-[var(--text-secondary)]">Framing</h2>
              {layout.mode !== 'blur' && (
                <button type="button" className={smallButton} title="Reset framing for this layout. Keep the cutouts, captions and sound."
                  onClick={onResetFraming}>Reset framing</button>
              )}
              <button
                type="button"
                disabled={preparing || facecamStatus === 'searching'}
                onClick={onFindFacecam}
                className="pressable inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded border border-[var(--border-hairline)] px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:pointer-events-none disabled:opacity-45"
              >
                {facecamStatus === 'searching' ? 'Searching…' : 'Find cam'}
              </button>
            </div>
            <div
              role="status"
              className="mt-1 flex min-h-6 items-center justify-between gap-2 text-[12px] text-[var(--text-muted)] empty:hidden"
            >
              {suggesting ? (
                <>
                  <span className="text-[var(--text-secondary)]">Is this your cam?</span>
                  <span className="flex shrink-0 gap-1">
                    <button type="button" onClick={onApplySuggestedCam} className={smallButton}>
                      {usesFacecam ? 'Use cam' : 'Use in Split'}
                    </button>
                    <button type="button" onClick={onDismissSuggestedCam} className={smallButton}>
                      {usesFacecam ? 'Dismiss' : 'No cam'}
                    </button>
                  </span>
                </>
              ) : facecamStatus === 'none' ? (
                <span>No cam found in this clip</span>
              ) : facecamStatus === 'same' && usesFacecam ? (
                <span>Your cam is already framed</span>
              ) : framingNote ? (
                <span>{framingNote === 'facecam' ? 'Cam found' : framingNote === 'preset' ? 'Preset applied'
                  : 'Reused framing from a clip of the same size'}</span>
              ) : null}
            </div>

            <div className="mt-2 flex flex-col gap-1">
              <p className="text-pretty text-[12px] text-[var(--text-muted)]">
                {layout.mode === 'blur' ? 'Keeps the whole picture. Blur fills any space around it.'
                  : layout.mode === 'full' ? cropDescription(layout.gameplayRect)
                  : layout.mode === 'split' ? 'Frame the cam in the source. Drag the divider in the preview to change its height above the game.'
                  : usesFacecam ? 'Crop the cam in the source. Move or resize it in the preview.'
                  : 'Adjust the game height over the blurred background. Turn on Show cam to add a camera.'}
                {layout.mode !== 'blur' && ' Framing stays the same throughout this Short.'}
              </p>

              {layout.mode === 'pip' && (
                <div className="mt-1">
                  <div className="mb-1.5 text-[12px] text-[var(--text-secondary)]">Corner</div>
                  <div className="grid grid-cols-2 gap-1">
                    {(['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const).map((pos) => (
                      <button
                        key={pos}
                        type="button"
                        onClick={() =>
                          onLayoutCommit({
                            ...layout,
                            pipPosition: pos,
                            pipX: undefined,
                            pipY: undefined
                          })
                        }
                        className={cn(
                          'pressable h-7 rounded border text-[12px] capitalize',
                          layout.pipX === undefined && layout.pipPosition === pos
                            ? 'border-[var(--accent)] bg-[var(--surface-raised)] text-[var(--text-primary)]'
                            : 'border-[var(--border-hairline)] bg-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-raised)]'
                        )}
                      >
                        {pos.replace('-', ' ')}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {layout.mode === 'wide-blur' && (
                <>
                  <HairlineSlider
                    label="Gameplay Height"
                    value={layout.blurGameplayHeight ?? 0.8}
                    min={0.45}
                    max={0.92}
                    step={0.01}
                    fineStep={0.005}
                    defaultValue={0.8}
                    display={`${Math.round((layout.blurGameplayHeight ?? 0.8) * 100)}%`}
                    onChange={(v) => onLayoutLiveChange({ ...layout, blurGameplayHeight: v })}
                    onCommit={(v) => onLayoutCommit({ ...layout, blurGameplayHeight: v })}
                  />
                  <HairlineSlider
                    label="Background Blur"
                    value={layout.blurStrength}
                    min={10}
                    max={42}
                    step={1}
                    defaultValue={24}
                    display={`${layout.blurStrength}px`}
                    onChange={(v) => onLayoutLiveChange({ ...layout, blurStrength: v })}
                    onCommit={(v) => onLayoutCommit({ ...layout, blurStrength: v })}
                  />
                  <div className="mt-1 flex items-center justify-between py-0.5">
                    <span className="text-[12px] text-[var(--text-secondary)]">Show cam</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={layout.wideBlurShowCam !== false}
                      aria-label="Show cam"
                      onClick={() =>
                        onLayoutCommit({
                          ...layout,
                          wideBlurShowCam: layout.wideBlurShowCam === false
                        })
                      }
                      className={cn(
                        'inline-flex h-4 w-7 items-center rounded-full border p-0.5 transition-colors',
                        layout.wideBlurShowCam !== false
                          ? 'border-[var(--accent)] bg-[var(--accent)]'
                          : 'border-[var(--border-strong)] bg-[var(--surface-raised)]'
                      )}
                    >
                      <span
                        className={cn(
                          'size-2.5 rounded-full bg-[var(--text-primary)] transition-transform',
                          layout.wideBlurShowCam !== false ? 'translate-x-3' : 'translate-x-0'
                        )}
                      />
                    </button>
                  </div>
                </>
              )}

              {layout.mode === 'blur' && (
                <HairlineSlider
                  label="Background Blur"
                  value={layout.blurStrength}
                  min={10}
                  max={42}
                  step={1}
                  defaultValue={24}
                  display={`${layout.blurStrength}px`}
                  onChange={(v) => onLayoutLiveChange({ ...layout, blurStrength: v })}
                  onCommit={(v) => onLayoutCommit({ ...layout, blurStrength: v })}
                />
              )}
            </div>
          </section>

          <section className="border-t border-[var(--border-hairline)] pt-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[12px] font-medium text-[var(--text-secondary)]">Screen cutouts · {hudCutouts.length}/{MAX_HUD_CUTOUTS}</h2>
              <button
                type="button"
                disabled={hudCutouts.length >= MAX_HUD_CUTOUTS}
                title="Copy a piece of the game screen, like the killfeed or minimap, onto the Short"
                onClick={onAddHud}
                className="pressable inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded border border-[var(--border-hairline)] px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:pointer-events-none disabled:opacity-45"
              >
                Add cutout
              </button>
            </div>
            <p className="mt-1.5 text-pretty text-[12px] text-[var(--text-muted)]">
              {hudCutouts.length === 0
                ? 'Copy a score or minimap into the Short.'
                : 'Drag the Copy box over the source. Move its matching Place box in the preview.'}
              {hudCutouts.length >= MAX_HUD_CUTOUTS && ' Remove one to add another.'}
            </p>
            {hudCutouts.length > 0 && (
              <ul className="mt-1.5 flex flex-col gap-0.5">
                {hudCutouts.map((c, i) => (
                  <li
                    key={c.id}
                    className={cn(
                      'flex h-7 items-center justify-between rounded',
                      c.id === selectedHudId ? 'bg-[var(--surface-raised)]' : 'hover:bg-[var(--surface-raised)]'
                    )}
                  >
                    <button
                      type="button"
                      aria-pressed={c.id === selectedHudId}
                      onClick={() => onSelectHud(c.id === selectedHudId ? null : c.id)}
                      className="flex h-full min-w-0 flex-1 items-center gap-2 px-1.5 text-left text-[12px] text-[var(--text-primary)]"
                    >
                      <span className="size-2 shrink-0 rounded-[2px] bg-[var(--hud)]" />
                      Cutout {i + 1}
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove cutout ${i + 1}`}
                      onClick={() => onRemoveHud(c.id)}
                      className="inline-flex size-6 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <X className="size-3.5" strokeWidth={1.5} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="border-t border-[var(--border-hairline)] pt-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[12px] font-medium text-[var(--text-secondary)]">Audio Tracks</h2>
              <span className="text-[12px] tabular-nums text-[var(--text-muted)]">
                {soloTrack !== null ? (
                  <button type="button" className={smallButton} onClick={() => onSoloTrack?.(null)}>Hear full mix</button>
                ) : audioTracks.length + (audioTracks.length === 1 ? ' track' : ' tracks')}
              </span>
            </div>

            {audioTracks.length > 0 && (
              <div className="mt-1 text-[12px] text-[var(--text-muted)]">
                <p>Volume and mute affect the export.{audioTracks.length > 1 && ' The mic selects speech for captions and pauses.'}</p>
                {initialMix?.some(m => !m.enabled) ? (
                  <p>The starting mix uses the combined track to avoid echo.</p>
                ) : initialMix?.some(m => m.gain === 0.63) ? (
                  <p>Game starts at 63% so speech is easier to hear.</p>
                ) : null}
                {initialMix && canResetMix && <button type="button" className={smallButton + ' mt-1'}
                  onClick={() => onAudioMixChange(initialMix)}>Restore starting mix</button>}
              </div>
            )}
            {soloTrack !== null && <p role="status" className="mt-1 text-[12px] text-[var(--text-secondary)]">
              Previewing {audioTracks.find(track => track.audioIndex === soloTrack)?.title} only. Export uses the full mix.
            </p>}
            <div className="mt-2 flex flex-col gap-2">
              {audioTracks.length === 0 ? (
                <p className="text-[12px] text-[var(--text-muted)]">This recording has no audio.</p>
              ) : (
                audioTracks.map((track) => {
                  const mix = audioMix.find((m) => m.audioIndex === track.audioIndex) ?? {
                    audioIndex: track.audioIndex,
                    enabled: true,
                    gain: 1
                  }
                  const analysis = audioAnalysis?.find((a) => a.audioIndex === track.audioIndex)
                  const solo = soloTrack === track.audioIndex
                  const badge = roleBadgeLabel(analysis?.role)
                  const showBadge = badge && !track.title.toLowerCase().includes(badge.toLowerCase())
                  const isCaptionSource = captionSourceIndex === track.audioIndex

                  return (
                    <div
                      key={track.audioIndex}
                      className="rounded-md border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] p-2"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span
                            title={track.title}
                            className="min-w-0 truncate text-[12px] font-medium text-[var(--text-primary)]"
                          >
                            {track.title}
                          </span>
                          {showBadge && (
                            <span className="shrink-0 whitespace-nowrap rounded border border-[var(--border-hairline)] bg-[var(--surface-raised)] px-1 py-0.5 text-[11px] text-[var(--text-secondary)]">
                              {badge}
                            </span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          {onSoloTrack && (
                            <button
                              type="button"
                              aria-label={'Solo ' + track.title + ' in preview'}
                              aria-pressed={solo}
                              title={solo ? 'Hear the full mix' : 'Hear only this track in preview. Export stays unchanged.'}
                              onClick={() => onSoloTrack(solo ? null : track.audioIndex)}
                              className={cn(
                                'pressable inline-flex size-6 items-center justify-center rounded',
                                solo
                                  ? 'bg-[var(--surface-raised)] text-[var(--accent)]'
                                  : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                              )}
                            >
                              <Headphones className="size-3.5" strokeWidth={1.5} />
                            </button>
                          )}
                          {audioTracks.length >= 2 && (
                            <button
                              type="button"
                              aria-label={'Use ' + track.title + ' for captions and pause detection'}
                              aria-pressed={isCaptionSource}
                              title={
                                isCaptionSource
                                  ? 'Selected for captions and pause detection'
                                  : 'Use for captions and pause detection'
                              }
                              onClick={() => onSelectCaptionSource(track.audioIndex)}
                              className={cn(
                                'pressable inline-flex size-6 items-center justify-center rounded',
                                isCaptionSource
                                  ? 'bg-[var(--surface-raised)] text-[var(--accent)]'
                                  : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                              )}
                            >
                              <Mic className="size-3.5" strokeWidth={1.5} />
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={
                              mix.enabled ? `Mute ${track.title}` : `Unmute ${track.title}`
                            }
                            title={mix.enabled ? 'Mute in preview and export' : 'Unmute in preview and export'}
                            onClick={() => toggleTrack(track.audioIndex)}
                            className={cn(
                              'pressable inline-flex size-6 items-center justify-center rounded',
                              mix.enabled
                                ? 'text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                                : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)]'
                            )}
                          >
                            {mix.enabled ? (
                              <Volume2 className="size-3.5" strokeWidth={1.5} />
                            ) : (
                              <VolumeX className="size-3.5" strokeWidth={1.5} />
                            )}
                          </button>
                        </div>
                      </div>

                      {mix.enabled && (
                        <HairlineSlider
                          label="Volume"
                          ariaLabel={`${track.title} volume`}
                          value={mix.gain}
                          min={0}
                          max={2}
                          step={0.05}
                          fineStep={0.01}
                          defaultValue={1}
                          display={`${Math.round(mix.gain * 100)}%`}
                          onChange={(v) => updateTrackGain(track.audioIndex, v)}
                          onCommit={(v) => updateTrackGain(track.audioIndex, v, true)}
                        />
                      )}
                    </div>
                  )
                })
              )}
            </div>
          </section>
        </div>
      )}
      {activeTab === 'export' && (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto -ml-1 px-1 pb-1 text-[12px] text-[var(--text-secondary)] [scrollbar-width:thin]">
          <section>
            <h2 className="font-medium text-[var(--text-primary)]">Export folder</h2>
            <p className="mt-1">{exportSettings.outputDir ? 'Used for all recordings until you reset it.' : 'Beside each recording.'}</p>
            {exportSettings.outputDir && (
              <p className="mt-1 max-h-20 select-text overflow-y-auto [overflow-wrap:anywhere]">{exportSettings.outputDir}</p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button type="button" className={cn(smallButton, 'h-7 gap-1.5')} onClick={onPickOutputFolder}>
                <FolderOpen className="size-3.5" strokeWidth={1.5} />
                Change folder
              </button>
              {exportSettings.outputDir && (
                <button type="button" onClick={onClearOutputFolder} className="h-7 hover:underline">
                  Use recording folder
                </button>
              )}
            </div>
          </section>
          <section className="border-t border-[var(--border-hairline)] pt-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-medium text-[var(--text-primary)]">Frame rate</h2>
              {sourceFps > 0 && <span className="tabular-nums">Source {Number(sourceFps.toFixed(2))} fps</span>}
            </div>
            <div className="my-1.5 grid auto-cols-fr grid-flow-col gap-1">
              {frameRates.map(fps => (
                <button type="button" key={fps} aria-pressed={exportSettings.fps === fps}
                  onClick={() => onExportSettingsChange({ ...exportSettings, fps })}
                  className={cn('h-7 rounded border tabular-nums', exportSettings.fps === fps
                    ? 'border-[var(--accent)] bg-[var(--surface-raised)] text-[var(--text-primary)]'
                    : 'border-[var(--border-hairline)] hover:bg-[var(--surface-raised)]')}>
                  {fps} fps{!canExport120 && (sourceFps === fps ? ' (match)'
                    : closestFrameRate(sourceFps) === fps && ' (closest)')}
                </button>
              ))}
            </div>
            <p className="text-pretty">{frameRateHint(sourceFps, canExport120)}</p>
          </section>
          <HairlineSlider
            label="Target bitrate"
            value={exportSettings.bitrateMbps}
            min={8}
            max={28}
            step={2}
            fineStep={1}
            defaultValue={16}
            display={`${exportSettings.bitrateMbps} Mbps`}
            onChange={(v) => onExportSettingsChange({ ...exportSettings, bitrateMbps: v })}
          />
          <p className="-mt-2 text-pretty">
            Higher rates save more data each second. They can preserve detail and increase file size.
          </p>
          <details className="border-t border-[var(--border-hairline)] pt-2">
            <summary className="cursor-pointer py-1 font-medium text-[var(--text-primary)]">Diagnostics</summary>
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 [overflow-wrap:anywhere]">
              <dt>Encoder</dt><dd>{formatEncoderLabel(capabilities?.selectedEncoder)}</dd>
              <dt>FFmpeg</dt>
              <dd>{capabilities?.lgplStatus === 'verified' ? 'LGPL build verified'
                : capabilities?.lgplStatus === 'gpl' ? 'GPL build blocked' : 'Build unverified'}</dd>
              <dt>Speech</dt><dd>{capabilities?.whisperDeviceName ?? 'No device reported'}</dd>
            </dl>
            <button type="button" onClick={() => window.clip2short.openErrorLog().catch(() => {})}
              className="mt-2 inline-flex h-7 items-center gap-1 hover:underline">
              <FileText className="size-3.5" strokeWidth={1.5} />
              Open log
            </button>
          </details>
        </div>
      )}
    </aside>
  )
})
