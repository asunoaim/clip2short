import { Activity, memo, useState } from 'react'
import { ChevronDown, FileText, FolderOpen, Headphones, Mic, Volume2, VolumeX, X } from 'lucide-react'
import { Collapsible } from '@base-ui/react/collapsible'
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
import { formatEncoderLabel } from '@shared/ffmpeg-args'
import { MAX_HUD_CUTOUTS } from '@shared/hud'
import { cropDescription } from '../lib/layoutLabels'
import { navigateOptions } from '../lib/editorKeys'
import { cn } from '@renderer/lib/cn'
import type { PlaybackClock } from '@renderer/lib/playbackClock'
import { HairlineSlider } from './HairlineSlider'
import { CaptionsPanel } from './CaptionsPanel'

export type InspectorTab = 'layout' | 'captions'
/** 'same': the search found the box that is already framed */
export type FacecamStatus = 'idle' | 'searching' | 'none' | 'suggested' | 'same'

interface InspectorProps {
  activeTab: InspectorTab
  onSelectTab: (tab: InspectorTab) => void
  layout: LayoutConfig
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

const smallButton =
  'pressable inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded border border-[var(--border-strong)] px-2 text-[12px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'

export const Inspector = memo(function Inspector({
  activeTab,
  onSelectTab,
  layout,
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
  const [advancedOpen, setAdvancedOpen] = useState(false)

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
  const needsModelSetup =
    !bgCaptionProgress &&
    audioTracks.length > 0 &&
    Boolean(capabilities?.whisperFound) &&
    (capabilities?.installedModels.length ?? 0) === 0
  const showCaptionStatus =
    !bgCaptionProgress && (needsModelSetup || (trimOutsideTranscript && captionStyle.enabled))
  const captionsAttentionTitle = needsModelSetup
    ? 'Set up local speech model for auto-captions'
    : trimOutsideTranscript && captionStyle.enabled
      ? 'Trim extends past transcribed captions'
      : undefined

  return (
    <aside className="flex w-72 shrink-0 flex-col border-l border-[var(--border-hairline)] bg-[var(--surface-base)] p-3">
      <div
        role="tablist"
        aria-label="Inspector sections"
        onKeyDown={navigateOptions}
        className="mb-3 grid h-8 shrink-0 grid-cols-2 rounded-md border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] p-0.5"
      >
        <button
          type="button"
          role="tab"
          tabIndex={activeTab === 'layout' ? 0 : -1}
          aria-selected={activeTab === 'layout'}
          onClick={() => onSelectTab('layout')}
          className={cn(
            'rounded text-[12px] font-medium transition-colors',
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
          title={captionsAttentionTitle}
          onClick={() => onSelectTab('captions')}
          className={cn(
            'flex items-center justify-center gap-1.5 rounded text-[12px] font-medium transition-colors',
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
            <span className={needsModelSetup ? 'text-[var(--text-muted)]' : 'text-[var(--warning)]'}>
              {needsModelSetup ? 'Set up' : 'Partial'}
            </span>
          )}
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
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden [scrollbar-width:thin]">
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

          <Collapsible.Root
            open={advancedOpen}
            onOpenChange={setAdvancedOpen}
            className="mt-auto border-t border-[var(--border-hairline)] pt-3"
          >
            <Collapsible.Trigger className="flex h-7 w-full items-center justify-between text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
              <span>Advanced Export</span>
              <ChevronDown
                className={cn('size-3.5 transition-transform', advancedOpen ? 'rotate-180' : '')}
                strokeWidth={1.5}
              />
            </Collapsible.Trigger>
            <Collapsible.Panel className="mt-2 flex flex-col gap-2">
              <div>
                <div className="mb-1 text-[12px] text-[var(--text-secondary)]">Frame Rate</div>
                <div className="grid grid-cols-2 gap-1">
                  {([30, 60] as const).map((fps) => (
                    <button
                      key={fps}
                      type="button"
                      onClick={() => onExportSettingsChange({ ...exportSettings, fps })}
                      className={cn(
                        'pressable h-7 rounded border text-[12px] tabular-nums',
                        exportSettings.fps === fps
                          ? 'border-[var(--accent)] bg-[var(--surface-raised)] text-[var(--text-primary)]'
                          : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)]'
                      )}
                    >
                      {fps} fps
                    </button>
                  ))}
                </div>
              </div>

              <HairlineSlider
                label="Target Bitrate"
                value={exportSettings.bitrateMbps}
                min={8}
                max={28}
                step={2}
                fineStep={1}
                defaultValue={16}
                display={`${exportSettings.bitrateMbps} Mbps`}
                onChange={(v) => onExportSettingsChange({ ...exportSettings, bitrateMbps: v })}
              />

              <div>
                <div className="mb-1 text-[12px] text-[var(--text-secondary)]">Export Folder</div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title={exportSettings.outputDir || 'Same folder as source clip'}
                    onClick={onPickOutputFolder}
                    className="pressable flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] px-2 text-left text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)]"
                  >
                    <FolderOpen className="size-3.5 shrink-0" strokeWidth={1.5} />
                    <span className="truncate">
                      {exportSettings.outputDir
                        ? (exportSettings.outputDir.split(/[\\/]/).filter(Boolean).pop() ??
                          exportSettings.outputDir)
                        : 'Same as source clip'}
                    </span>
                  </button>
                  {exportSettings.outputDir && (
                    <button
                      type="button"
                      aria-label="Reset export folder to source clip folder"
                      title="Reset to source clip folder"
                      onClick={onClearOutputFolder}
                      className="pressable inline-flex size-7 shrink-0 items-center justify-center rounded border border-[var(--border-hairline)] text-[var(--text-muted)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)]"
                    >
                      <X className="size-3.5" strokeWidth={1.5} />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
                <span className="shrink-0">Encoder</span>
                <span className="min-w-0 truncate text-[var(--text-secondary)]">
                  {formatEncoderLabel(capabilities?.selectedEncoder)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
                <span className="shrink-0">Speech</span>
                <span
                  title={capabilities?.whisperDeviceName ?? 'Not installed'}
                  className="truncate text-[var(--text-secondary)]"
                >
                  {capabilities?.whisperDeviceName ?? 'Not installed'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
                <span className="shrink-0">Diagnostics</span>
                <button
                  type="button"
                  onClick={() => {
                    window.clip2short.openErrorLog().catch(() => {})
                  }}
                  className="inline-flex items-center gap-1 text-[12px] text-[var(--text-secondary)] underline decoration-[var(--border-strong)] underline-offset-2 hover:text-[var(--text-primary)] hover:decoration-[var(--text-primary)]"
                >
                  <FileText className="size-3.5 shrink-0" strokeWidth={1.5} />
                  <span>Open log</span>
                </button>
              </div>
            </Collapsible.Panel>
          </Collapsible.Root>
        </div>
      )}
    </aside>
  )
})
