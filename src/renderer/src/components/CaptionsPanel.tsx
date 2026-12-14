import { Activity, memo, useState } from 'react'
import { AlertTriangle, Download, RefreshCw, Subtitles } from 'lucide-react'
import { navigateOptions } from '@renderer/lib/editorKeys'
import {
  CAPTION_LANGUAGE_OPTIONS,
  SPEECH_MODELS,
  type AudioTrackAnalysis,
  type AudioTrackInfo,
  type CaptionDocument,
  type CaptionLanguage,
  type CaptionStyleConfig,
  type CaptionStyleId,
  type EngineCapabilities,
  type JobProgress,
  type LayoutMode,
  type TrimRange,
  type WhisperModelId
} from '@shared/types'
import { CAPTION_HIGHLIGHT_PRESETS, CAPTION_STYLES } from '@shared/caption-renderer'
import { formatCompactDuration } from '@shared/timecode'
import { cn } from '@renderer/lib/cn'
import type { PlaybackClock } from '@renderer/lib/playbackClock'
import { HairlineSlider } from './HairlineSlider'
import { TranscriptEditor } from './TranscriptEditor'

const LANGUAGE_OPTIONS: ReadonlyArray<{ value: CaptionLanguage; label: string }> =
  CAPTION_LANGUAGE_OPTIONS

const models = Object.values(SPEECH_MODELS).map(model => ({
  ...model, size: Math.round(model.sizeBytes / 1_000_000)
}))

interface CaptionsPanelProps {
  capabilities: EngineCapabilities | null
  layoutMode: LayoutMode
  audioTracks: AudioTrackInfo[]
  audioAnalysis?: AudioTrackAnalysis[]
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
  modelDownloadProgress: JobProgress | null
  modelDownloadError: string | null
  transcribeProgress: JobProgress | null
  transcribeError: string | null
  onDownloadModel: (modelId: WhisperModelId) => void
  onCancelJob: (jobId: string) => void
  onSelectModel: (modelId: WhisperModelId) => void
  onSelectLanguage: (lang: CaptionLanguage) => void
  onSelectCaptionSource: (audioIndex: number) => void
  preparing: boolean
  onRetranscribe: () => void
  onStyleLiveChange: (next: CaptionStyleConfig) => void
  onStyleCommit: (next: CaptionStyleConfig) => void
  onSeek: (sec: number) => void
  onPauseForEdit: () => void
  onEditWord: (wordId: string, nextText: string) => void
  onToggleDeleteWord: (wordId: string, deleted: boolean) => void
  onMergeWordWithNext: (wordId: string) => void
  onSplitWord: (wordId: string, splitInputText?: string, cursorIndex?: number) => string | null
}

export const CaptionsPanel = memo(function CaptionsPanel({
  capabilities,
  layoutMode,
  audioTracks,
  audioAnalysis,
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
  modelDownloadProgress,
  modelDownloadError,
  transcribeProgress,
  transcribeError,
  onDownloadModel,
  onCancelJob,
  onSelectModel,
  onSelectLanguage,
  onSelectCaptionSource,
  preparing,
  onRetranscribe,
  onStyleLiveChange,
  onStyleCommit,
  onSeek,
  onPauseForEdit,
  onEditWord,
  onToggleDeleteWord,
  onMergeWordWithNext,
  onSplitWord
}: CaptionsPanelProps) {
  const [view, setView] = useState<'Transcript' | 'Style' | 'Speech'>('Transcript')

  const installedModels = capabilities?.installedModels ?? []
  const hasAnyModel = installedModels.length > 0
  const whisperFound = capabilities?.whisperFound ?? false
  const hasAudio = audioTracks.length > 0
  const defaultPositionY = layoutMode === 'split' ? 0.62 : 0.72

  if (!hasAudio) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-4 text-center">
        <Subtitles className="size-5 text-[var(--text-muted)]" strokeWidth={1.5} />
        <p className="mt-2 text-[12px] text-[var(--text-secondary)]">
          This recording has no audio track. Open a recording with speech to add captions.
        </p>
      </div>
    )
  }

  if (!whisperFound) {
    return (
      <div className="flex flex-col gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] p-3">
        <div className="text-[13px] font-medium text-[var(--text-primary)]">
          Speech engine not available
        </div>
        <p className="text-pretty text-[12px] text-[var(--text-secondary)]">
          Local speech engine files are missing from this installation. Reinstall Clip2Short to enable offline auto-captions.
        </p>
      </div>
    )
  }

  if (!hasAnyModel) {
    return (
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto rounded-md border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] p-3">
        <div>
          <div className="text-[13px] font-medium text-[var(--text-primary)]">
            Optional captions
          </div>
          <p className="mt-1 text-pretty text-[12px] text-[var(--text-secondary)]">
            Start with Small for a shorter download. Try Turbo if Small misses words.
            Either model transcribes this selection on your PC. Your recording stays here.
          </p>
        </div>

        {modelDownloadProgress ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex min-w-0 items-center justify-between gap-2 text-[12px]">
              <span className="min-w-0 truncate text-[var(--text-primary)]">
                {modelDownloadProgress.stage}
              </span>
              <span className="shrink-0 tabular-nums text-[var(--text-secondary)]">
                {Math.max(0, Math.min(100, Math.round(modelDownloadProgress.percent)))}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-base)]">
              <div
                className="h-full bg-[var(--accent)]"
                style={{
                  width: `${Math.max(4, Math.min(100, modelDownloadProgress.percent))}%`
                }}
              />
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => onCancelJob(modelDownloadProgress.jobId)}
                className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {models.map(model => (
              <button key={model.id} type="button" onClick={() => onDownloadModel(model.id)}
                className={cn('pressable inline-flex h-8 w-full items-center justify-center gap-1.5 rounded border px-3 text-[12px]',
                  model.id === 'small-q5_1'
                    ? 'border-[var(--border-strong)] bg-[var(--surface-raised)] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                    : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)]')}>
                <Download className="size-3.5" strokeWidth={1.5} />
                <span>Download {model.label} ({model.size} MB)</span>
              </button>
            ))}
          </div>
        )}

        {modelDownloadError && (
          <p className="max-h-28 overflow-y-auto text-pretty text-[12px] text-[var(--danger)] [overflow-wrap:anywhere]">
            {modelDownloadError}
          </p>
        )}
      </div>
    )
  }

  const isDownloading = modelDownloadProgress !== null
  const isTranscribing = transcribeProgress !== null

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overflow-x-hidden">
      <div className="shrink-0 text-[12px] text-[var(--text-primary)]">
        <div className="flex min-h-7 items-center justify-between gap-1">
          <label className="flex min-h-7 items-center gap-2">
            <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={captionStyle.enabled}
              onChange={e => onStyleCommit({ ...captionStyle, enabled: e.target.checked })} />
            Include in this Short
          </label>
          <button type="button" disabled={preparing || isTranscribing || isDownloading}
            onClick={onRetranscribe} title="Transcribe the current selection"
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-hairline)] px-2 text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] disabled:opacity-45">
            <RefreshCw className="size-3" strokeWidth={1.5} />
            {captionDoc ? 'Re-run' : 'Transcribe'}
          </button>
        </div>
        <label className="flex min-h-7 items-center gap-2 text-[var(--text-secondary)]"
          title="Generate and include captions for new recordings and Add Short. Drafts and duplicates keep their own settings.">
          <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={autoCaptions}
            onChange={e => onAutoCaptionsChange(e.target.checked)} />
          Auto-caption new clips and Shorts
        </label>
      </div>
      <div role="tablist" aria-label="Caption tools" onKeyDown={navigateOptions}
        className="grid h-8 shrink-0 grid-cols-3 rounded border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] p-0.5">
        {(['Transcript', 'Style', 'Speech'] as const).map(tool => (
          <button key={tool} type="button" role="tab" aria-selected={view === tool} tabIndex={view === tool ? 0 : -1}
            onClick={() => setView(tool)}
            className={cn('rounded text-[12px]', view === tool
              ? 'bg-[var(--surface-raised)] text-[var(--text-primary)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]')}>
            {tool}
          </button>
        ))}
      </div>

      {replacedEditsNote && (
        <p
          role="status"
          className="shrink-0 rounded border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] px-2 py-1.5 text-pretty text-[12px] text-[var(--text-secondary)]"
        >
          New captions replaced your text edits. Press Ctrl+Z to get them back.
        </p>
      )}

      {trimOutsideTranscript && captionDoc && (
        <div className="flex shrink-0 items-center justify-between gap-2 rounded border border-[var(--warning)]/40 bg-[var(--surface-backdrop)] px-2 py-1.5 text-[12px]">
          <div className="flex min-w-0 items-center gap-1.5 text-[var(--text-secondary)]">
            <AlertTriangle className="size-3.5 shrink-0 text-[var(--warning)]" strokeWidth={1.5} />
            <span className="text-pretty tabular-nums">
              Captions only cover {formatCompactDuration(captionDoc.transcribedRange.startSec)}–
              {formatCompactDuration(captionDoc.transcribedRange.endSec)}
            </span>
          </div>
          <button
            type="button"
            disabled={preparing}
            onClick={onRetranscribe}
            className="pressable shrink-0 rounded disabled:opacity-45 bg-[var(--surface-raised)] px-2 py-0.5 font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            Transcribe trim
          </button>
        </div>
      )}

      {/* Active download or transcription progress */}
      {(modelDownloadProgress || transcribeProgress) && (
        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] p-2.5">
          {(() => {
            const active = modelDownloadProgress ?? transcribeProgress!
            const pct = Math.max(0, Math.min(100, Math.round(active.percent)))
            return (
              <>
                <div className="flex min-w-0 items-center justify-between gap-2 text-[12px]">
                  <span className="min-w-0 truncate text-[var(--text-primary)]">{active.stage}</span>
                  <span className="shrink-0 tabular-nums text-[var(--text-secondary)]">
                    {pct}%
                    {active.etaSec !== null && active.etaSec > 0 ? ` (${active.etaSec}s)` : ''}
                  </span>
                </div>
                <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[var(--surface-base)]">
                  <div
                    className="h-full bg-[var(--accent)]"
                    style={{ width: `${Math.max(4, pct)}%` }}
                  />
                </div>
                <div className="mt-1.5 flex justify-end">
                  <button
                    type="button"
                    onClick={() => onCancelJob(active.jobId)}
                    className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    Cancel
                  </button>
                </div>
              </>
            )
          })()}
        </div>
      )}

      {(modelDownloadError || transcribeError) && (
        <div className="shrink-0 rounded-md border border-[var(--danger)]/40 bg-[var(--surface-backdrop)] p-2 text-[12px] text-[var(--danger)]">
          <p className="max-h-28 overflow-y-auto text-pretty [overflow-wrap:anywhere]">
            {modelDownloadError ?? transcribeError}
          </p>
        </div>
      )}

      {view === 'Speech' && (
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-1">
          <div className="flex min-w-0 flex-col gap-2">
            <label className="flex min-w-0 flex-col gap-1">
              <span className="text-[12px] text-[var(--text-muted)]">Language</span>
              <select
                disabled={preparing || isDownloading || isTranscribing}
                value={captionLanguage}
                onChange={(e) => {
                  onSelectLanguage(e.target.value as CaptionLanguage)
                }}
                className="h-7 w-full min-w-0 rounded border border-[var(--border-hairline)] bg-[var(--surface-raised)] px-2 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.value === 'auto' ? 'Detect language' : opt.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex flex-col gap-1 text-[12px] text-[var(--text-muted)]">
              <span>Speech model</span>
              <div className="grid grid-cols-2 gap-1.5">
                {models.map(model => {
                  const installed = installedModels.includes(model.id)
                  const active = activeModelId === model.id && installed
                  return (
                    <button type="button" key={model.id} aria-pressed={active}
                      disabled={preparing || isDownloading || isTranscribing}
                      onClick={() => onSelectModel(model.id)}
                      className={cn('flex min-h-8 items-center justify-center gap-1 rounded border tabular-nums disabled:opacity-45',
                        active ? 'border-[var(--accent)] bg-[var(--surface-raised)] text-[var(--text-primary)]'
                          : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]')}>
                      {!installed && <Download className="size-3.5" strokeWidth={1.5} />}
                      {model.label}{!installed && ' ' + model.size + ' MB'}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
          {audioTracks.length >= 2 && (() => {
            const activeTrack = audioTracks.find((t) => t.audioIndex === captionSourceIndex)
            const activeRole = audioAnalysis?.find((a) => a.audioIndex === captionSourceIndex)?.role
            const activeTag = activeRole === 'mic' ? ' (Mic)' : activeRole === 'master' ? ' (Master)' : ''
            const activeTitle = activeTrack ? `${activeTrack.title}${activeTag}` : undefined
            return (
              <label className="flex min-w-0 flex-col gap-1">
                <span className="text-[12px] text-[var(--text-muted)]">Speech track</span>
                <select
                  disabled={preparing || isDownloading || isTranscribing}
                  value={captionSourceIndex}
                  title={activeTitle}
                  onChange={(e) => {
                    onSelectCaptionSource(Number(e.target.value))
                  }}
                  className="h-7 w-full min-w-0 max-w-full rounded border border-[var(--border-hairline)] bg-[var(--surface-raised)] px-2 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                >
                  {audioTracks.map((t) => {
                    const role = audioAnalysis?.find((a) => a.audioIndex === t.audioIndex)?.role
                    const tag = role === 'mic' ? ' (Mic)' : role === 'master' ? ' (Master)' : ''
                    return (
                      <option key={t.audioIndex} value={t.audioIndex}>
                        {t.title}
                        {tag}
                      </option>
                    )
                  })}
                </select>
              </label>
            )
          })()}
          <p className="text-pretty text-[12px] text-[var(--text-secondary)]">
            Clip2Short listens for the language unless you pick one. Changing the language or model
            transcribes this selection again on your PC. A download starts only if the button shows a size.
          </p>
        </div>
      )}

      {view === 'Style' && (
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-1">
          <div className="grid grid-cols-4 gap-1">
            {(['pop', 'pill', 'bold', 'comic'] as CaptionStyleId[]).map((id) => {
              const meta = CAPTION_STYLES[id]
              const active = captionStyle.styleId === id
              return (
                <button
                  key={id}
                  aria-pressed={active}
                  type="button"
                  onClick={() =>
                    onStyleCommit({
                      ...captionStyle,
                      styleId: id,
                      highlightColor: meta.defaultHighlight
                    })
                  }
                  className={cn(
                    'h-8 rounded border text-[15px]',
                    active
                      ? 'border-[var(--accent)] bg-[var(--surface-raised)] text-[var(--text-primary)]'
                      : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)]'
                  )}
                >
                  <span style={{
                    fontFamily: meta.fontFamily, fontWeight: meta.fontWeight,
                    color: id === 'pill' ? undefined : meta.defaultHighlight,
                    backgroundColor: id === 'pill' ? meta.defaultHighlight : undefined
                  }} className="rounded px-1 text-[var(--text-primary)]">{meta.label}</span>
                </button>
              )
            })}
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] text-[var(--text-secondary)]">Highlight</span>
            <div className="flex items-center gap-1.5">
              {CAPTION_HIGHLIGHT_PRESETS.map((swatch) => {
                const selected =
                  captionStyle.highlightColor.toLowerCase() === swatch.color.toLowerCase()
                return (
                  <button
                    key={swatch.color}
                    aria-pressed={selected}
                    type="button"
                    aria-label={`Highlight ${swatch.label}`}
                    onClick={() => onStyleCommit({ ...captionStyle, highlightColor: swatch.color })}
                    className={cn(
                      'size-4 rounded-full border',
                      selected
                        ? 'scale-110 border-[var(--text-primary)] ring-1 ring-[var(--accent)]'
                        : 'border-[var(--border-strong)] opacity-85 hover:opacity-100'
                    )}
                    style={{ backgroundColor: swatch.color }}
                  />
                )
              })}
            </div>
          </div>

          <HairlineSlider
            label="Vertical Position"
            value={captionStyle.positionY}
            min={0.18}
            max={0.84}
            step={0.01}
            fineStep={0.002}
            defaultValue={defaultPositionY}
            display={`${Math.round(captionStyle.positionY * 100)}%`}
            onChange={(v) => onStyleLiveChange({ ...captionStyle, positionY: v })}
            onCommit={(v) => onStyleCommit({ ...captionStyle, positionY: v })}
          />

          <HairlineSlider
            label="Text Size"
            value={captionStyle.fontScale}
            min={0.75}
            max={1.35}
            step={0.05}
            fineStep={0.01}
            defaultValue={1.0}
            display={`${Math.round(captionStyle.fontScale * 100)}%`}
            onChange={(v) => onStyleLiveChange({ ...captionStyle, fontScale: v })}
            onCommit={(v) => onStyleCommit({ ...captionStyle, fontScale: v })}
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <span className="mr-1 text-[12px] text-[var(--text-secondary)]">Words per caption</span>
              {([2, 3, 4] as const).map((count) => (
                <button
                  key={count}
                  aria-pressed={captionStyle.maxWordsPerCue === count}
                  type="button"
                  onClick={() => onStyleCommit({ ...captionStyle, maxWordsPerCue: count })}
                  className={cn(
                    'pressable h-6 w-7 rounded border text-[12px] tabular-nums',
                    captionStyle.maxWordsPerCue === count
                      ? 'border-[var(--accent)] bg-[var(--surface-raised)] text-[var(--text-primary)]'
                      : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)]'
                  )}
                >
                  {count}
                </button>
              ))}
            </div>

            <button
              type="button"
              aria-label="All caps"
              aria-pressed={captionStyle.uppercase}
              title="All caps"
              onClick={() => onStyleCommit({ ...captionStyle, uppercase: !captionStyle.uppercase })}
              className={cn(
                'pressable h-6 rounded border px-2 text-[12px] font-medium',
                captionStyle.uppercase
                  ? 'border-[var(--accent)] bg-[var(--surface-raised)] text-[var(--text-primary)]'
                  : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)]'
              )}
            >
              All caps
            </button>
          </div>
        </div>
      )}

      <Activity mode={view === 'Transcript' ? 'visible' : 'hidden'}>
        {captionDoc && isTranscribing ? (
          <p role="status" className="mx-2 text-pretty text-[12px] text-[var(--text-secondary)]">
            Updating the transcript. Cancel to keep editing the current words.
          </p>
        ) : captionDoc ? (
          <div className="flex min-h-[214px] flex-1 flex-col">
            <TranscriptEditor
              doc={captionDoc}
              trim={trim}
              playbackClock={playbackClock}
              isPlaying={isPlaying}
              onSeek={onSeek}
              onPauseForEdit={onPauseForEdit}
              onEditWord={onEditWord}
              onToggleDeleteWord={onToggleDeleteWord}
              onMergeWordWithNext={onMergeWordWithNext}
              onSplitWord={onSplitWord}
            />
          </div>
        ) : (
          !isTranscribing && !isDownloading && (
            <p className="my-auto px-3 text-center text-pretty text-[12px] text-[var(--text-secondary)]">
              {preparing ? 'Waiting for preview…' : 'Choose Transcribe to create captions for this selection.'}
            </p>
          )
        )}
      </Activity>
    </div>
  )
})
