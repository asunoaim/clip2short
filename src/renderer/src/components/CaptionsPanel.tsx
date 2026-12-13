import { memo, useState } from 'react'
import { AlertTriangle, ChevronDown, Download, RefreshCw, Subtitles } from 'lucide-react'
import { Collapsible } from '@base-ui/react/collapsible'
import {
  CAPTION_LANGUAGE_OPTIONS,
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

interface CaptionsPanelProps {
  capabilities: EngineCapabilities | null
  layoutMode: LayoutMode
  audioTracks: AudioTrackInfo[]
  audioAnalysis?: AudioTrackAnalysis[]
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
  const [styleOpen, setStyleOpen] = useState(true)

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
          This clip has no audio stream to transcribe.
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
      <div className="flex flex-col gap-3 rounded-md border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] p-3">
        <div>
          <div className="text-[13px] font-medium text-[var(--text-primary)]">
            Set up local auto-captions
          </div>
          <p className="mt-1 text-pretty text-[12px] text-[var(--text-secondary)]">
            Download the speech model once. Everything stays offline on your PC.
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
            <button
              type="button"
              onClick={() => onDownloadModel('small-q5_1')}
              className="pressable inline-flex h-8 w-full items-center justify-center gap-1.5 rounded border border-[var(--border-strong)] bg-[var(--surface-raised)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              <Download className="size-3.5" strokeWidth={1.5} />
              <span>Download Small (190 MB)</span>
            </button>
            <button
              type="button"
              onClick={() => onDownloadModel('large-v3-turbo-q5_0')}
              className="pressable inline-flex h-7 w-full items-center justify-center gap-1.5 rounded border border-[var(--border-hairline)] bg-transparent px-3 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)]"
            >
              <span>Download Turbo (574 MB)</span>
            </button>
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
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden">
      {/* Compact controls header */}
      <div className="flex shrink-0 flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={captionStyle.enabled}
            onClick={() => onStyleCommit({ ...captionStyle, enabled: !captionStyle.enabled })}
            className="flex items-center gap-2 text-[12px] font-medium text-[var(--text-primary)]"
          >
            <span
              className={cn(
                'inline-flex h-4 w-7 items-center rounded-full border p-0.5 transition-colors',
                captionStyle.enabled
                  ? 'border-[var(--accent)] bg-[var(--accent)]'
                  : 'border-[var(--border-strong)] bg-[var(--surface-raised)]'
              )}
            >
              <span
                className={cn(
                  'size-2.5 rounded-full bg-[var(--text-primary)] transition-transform',
                  captionStyle.enabled ? 'translate-x-3' : 'translate-x-0'
                )}
              />
            </span>
            <span>Show Captions</span>
          </button>

          <button
            type="button"
            disabled={preparing || isTranscribing || isDownloading}
            onClick={onRetranscribe}
            title="Re-transcribe trimmed section"
            className="pressable inline-flex h-7 items-center gap-1 rounded border border-[var(--border-hairline)] px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)] disabled:opacity-45"
          >
            <RefreshCw className="size-3" strokeWidth={1.5} />
            <span>{captionDoc ? 'Re-run' : 'Transcribe'}</span>
          </button>
        </div>

        {replacedEditsNote && (
          <p
            role="status"
            className="rounded border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] px-2 py-1.5 text-pretty text-[12px] text-[var(--text-secondary)]"
          >
            New captions replaced your text edits. Press Ctrl+Z to get them back.
          </p>
        )}

        {trimOutsideTranscript && captionDoc && (
          <div className="flex items-center justify-between gap-2 rounded border border-[var(--warning)]/40 bg-[var(--surface-backdrop)] px-2 py-1.5 text-[12px]">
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

        <div className="grid min-w-0 grid-cols-2 gap-1.5">
          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-[12px] text-[var(--text-muted)]">Language</span>
            <select
              value={captionLanguage}
              onChange={(e) => {
                onSelectLanguage(e.target.value as CaptionLanguage)
                e.currentTarget.blur()
              }}
              className="h-7 w-full min-w-0 rounded border border-[var(--border-hairline)] bg-[var(--surface-raised)] px-2 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <div className="flex flex-col gap-1">
            <span className="text-[12px] text-[var(--text-muted)]">Model</span>
            <div className="grid h-7 grid-cols-2 rounded border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] p-0.5">
              {(
                [
                  { id: 'small-q5_1', label: 'Small' },
                  { id: 'large-v3-turbo-q5_0', label: 'Turbo' }
                ] as const
              ).map((m) => {
                const installed = installedModels.includes(m.id)
                const active = activeModelId === m.id
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={isDownloading}
                    title={
                      installed
                        ? `Use ${m.label} model`
                        : `Download and switch to ${m.label} model`
                    }
                    onClick={() => onSelectModel(m.id)}
                    className={cn(
                      'inline-flex items-center justify-center gap-1 rounded text-[12px] font-medium transition-colors',
                      active
                        ? 'bg-[var(--surface-raised)] text-[var(--text-primary)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    )}
                  >
                    <span>{m.label}</span>
                    {!installed && <Download className="size-3 shrink-0 opacity-75" strokeWidth={1.5} />}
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
              <span className="text-[12px] text-[var(--text-muted)]">Caption Source</span>
              <select
                value={captionSourceIndex}
                title={activeTitle}
                onChange={(e) => {
                  onSelectCaptionSource(Number(e.target.value))
                  e.currentTarget.blur()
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
      </div>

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

      {/* Collapsible Style & Position drawer */}
      <Collapsible.Root
        open={styleOpen}
        onOpenChange={setStyleOpen}
        className="shrink-0 border-t border-[var(--border-hairline)] pt-2.5"
      >
        <Collapsible.Trigger className="flex h-7 w-full items-center justify-between text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
          <span>Style & Position</span>
          <ChevronDown
            className={cn('size-3.5 transition-transform', styleOpen ? 'rotate-180' : '')}
            strokeWidth={1.5}
          />
        </Collapsible.Trigger>
        <Collapsible.Panel className="mt-2 flex flex-col gap-2">
          <div className="grid grid-cols-4 gap-1">
            {(['pop', 'pill', 'bold', 'comic'] as CaptionStyleId[]).map((id) => {
              const meta = CAPTION_STYLES[id]
              const active = captionStyle.styleId === id
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() =>
                    onStyleCommit({
                      ...captionStyle,
                      styleId: id,
                      highlightColor: meta.defaultHighlight
                    })
                  }
                  className={cn(
                    'pressable h-7 rounded border text-[12px] font-medium',
                    active
                      ? 'border-[var(--accent)] bg-[var(--surface-raised)] text-[var(--text-primary)]'
                      : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)]'
                  )}
                >
                  {meta.label}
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

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <span className="mr-1 text-[12px] text-[var(--text-secondary)]">Words</span>
              {([2, 3, 4] as const).map((count) => (
                <button
                  key={count}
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
              AA
            </button>
          </div>
        </Collapsible.Panel>
      </Collapsible.Root>

      {/* Dedicated scrollable Transcript Editor */}
      {captionDoc ? (
        <div className="flex min-h-[140px] flex-1 flex-col border-t border-[var(--border-hairline)] pt-2.5">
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
        !isTranscribing && (
          <div className="flex flex-1 flex-col items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] p-4 text-center">
            <p className="text-[12px] text-[var(--text-secondary)]">{preparing ? 'Waiting for preview…' : 'Ready to transcribe.'}</p>
            <button
              type="button"
              disabled={preparing}
              onClick={onRetranscribe}
              className="pressable mt-2 inline-flex disabled:opacity-45 h-7 items-center gap-1.5 rounded border border-[var(--border-strong)] bg-[var(--surface-raised)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              <Subtitles className="size-3.5" strokeWidth={1.5} />
              <span>Generate Captions</span>
            </button>
          </div>
        )
      )}
    </div>
  )
})
