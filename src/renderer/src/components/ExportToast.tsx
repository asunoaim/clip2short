import { useEffect, useState } from 'react'
import { Check, Copy, FolderOpen, TriangleAlert } from 'lucide-react'
import type { ExportResult, JobProgress } from '@shared/types'
import { formatFileSize, formatShortDuration, middleTruncateFilename } from '@shared/timecode'
import { basename } from '@renderer/lib/editorKeys'
import { ChoiceToast, DismissButton, JobProgressBar } from './StatusPrimitives'

interface ExportToastProps {
  onRetry?: () => void
  onPickFolder: () => void
  sourceName?: string
  length?: string
  captions?: string
  progress: JobProgress | null
  result: ExportResult | null
  error: string | null
  pendingCaptionsChoice: { percent: number; waiting: boolean } | null
  pendingStaleCaptionsChoice: { rangeLabel: string | null; hasManualEdits: boolean } | null
  onWaitForCaptionsExport: () => void
  onExportWithoutCaptions: () => void
  onUpdateCaptionsAndExport: () => void
  onExportAnyway: () => void
  onCancelPendingChoice: () => void
  onCancel: (jobId: string) => void
  onDismiss: () => void
  onMakeAnother: () => void
}

const actionBtn =
  'pressable inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded bg-[var(--surface-base)] px-2 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'

export function ExportToast({
  sourceName, length, captions, onRetry, onPickFolder,
  progress, result, error, pendingCaptionsChoice, pendingStaleCaptionsChoice,
  onWaitForCaptionsExport, onExportWithoutCaptions, onUpdateCaptionsAndExport, onExportAnyway,
  onCancelPendingChoice, onCancel, onDismiss, onMakeAnother
}: ExportToastProps) {
  const [copyState, setCopyState] = useState<'idle' | 'copying' | 'copied' | 'failed'>('idle')
  const copied = copyState === 'copied'
  useEffect(() => {
    if (!copied) return
    const reset = setTimeout(() => setCopyState('idle'), 1800)
    return () => clearTimeout(reset)
  }, [copied])

  if (!progress && !result && !error && !pendingCaptionsChoice && !pendingStaleCaptionsChoice) return null

  const handleCopy = async () => {
    if (!result) return
    setCopyState('copying')
    try {
      await window.clip2short.copyFileToClipboard(result.outputPath)
      setCopyState('copied')
    } catch {
      setCopyState('failed')
    }
  }

  const hasChoice = Boolean(pendingCaptionsChoice || pendingStaleCaptionsChoice)
  const showOutcome = !progress && !hasChoice
  const endedEarlyAt = result?.endedEarlyAtSec === undefined ? null : formatShortDuration(result.endedEarlyAtSec)
  const exportedFileName = result ? basename(result.outputPath) : null

  return (
    <div className="pointer-events-auto w-full max-w-80 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-raised)] p-3 shadow-lg">
      {sourceName && (progress || result || error) && !hasChoice && (
        <p title={sourceName} className="mb-1 truncate text-[12px] text-[var(--text-secondary)]">
          From {middleTruncateFilename(sourceName, 36)}
        </p>
      )}

      {pendingStaleCaptionsChoice && !progress && !pendingCaptionsChoice && (
        <ChoiceToast
          role="group"
          ariaLabel="Caption options for export"
          title={pendingStaleCaptionsChoice.rangeLabel ? 'Trim extends past captions' : 'Captions are on but not ready'}
          description={
            pendingStaleCaptionsChoice.rangeLabel ? (
              <>
                Captions only cover {pendingStaleCaptionsChoice.rangeLabel}.{' '}
                {pendingStaleCaptionsChoice.hasManualEdits
                  ? 'Updating will replace your manual text edits.'
                  : 'Update captions for this trim before exporting?'}
              </>
            ) : (
              'Generate captions for this Short or skip them for this export.'
            )
          }
          dismissLabel="Cancel export"
          onDismiss={onCancelPendingChoice}
          primaryAction={{
            label: pendingStaleCaptionsChoice.rangeLabel ? 'Update & Export' : 'Generate & Export',
            onClick: onUpdateCaptionsAndExport
          }}
          secondaryAction={{
            label: pendingStaleCaptionsChoice.rangeLabel ? 'Export anyway' : 'Skip Captions',
            onClick: pendingStaleCaptionsChoice.rangeLabel ? onExportAnyway : onExportWithoutCaptions
          }}
        />
      )}

      {pendingCaptionsChoice && !progress && (
        <ChoiceToast
          title={pendingCaptionsChoice.waiting ? 'Waiting for captions to finish…' : 'Captions are still transcribing'}
          description={
            pendingCaptionsChoice.waiting
              ? `Export will start automatically (${pendingCaptionsChoice.percent}%).`
              : `Progress: ${pendingCaptionsChoice.percent}%. Wait to include them or export now without captions.`
          }
          dismissLabel="Cancel export"
          onDismiss={onCancelPendingChoice}
          primaryAction={pendingCaptionsChoice.waiting ? undefined : { label: 'Wait & Export', onClick: onWaitForCaptionsExport }}
          secondaryAction={pendingCaptionsChoice.waiting ? undefined : { label: 'Skip Captions', onClick: onExportWithoutCaptions }}
        />
      )}

      {progress && (
        <div>
          <JobProgressBar
            progress={progress}
            onCancel={onCancel}
            etaSuffix="s left"
            stageClassName="font-medium text-[var(--text-primary)]"
          />
        </div>
      )}

      {result && showOutcome && (
        <div role="status">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-primary)]">
                {result.endedEarlyAtSec === undefined
                  ? <Check className="size-4 shrink-0 text-[var(--success)]" strokeWidth={1.75} />
                  : <TriangleAlert className="size-4 shrink-0 text-[var(--warning)]" strokeWidth={1.75} />}
                <span>{result.endedEarlyAtSec === undefined ? 'Short exported' : 'Short ends early'}</span>
              </div>
              {exportedFileName && (
                <div title={result.outputPath} className="mt-0.5 truncate text-[12px] text-[var(--text-secondary)]">
                  {middleTruncateFilename(exportedFileName, 36)}
                </div>
              )}
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] tabular-nums text-[var(--text-muted)]">
                <span>{endedEarlyAt ?? length} · {formatFileSize(result.sizeBytes)} · {captions}</span>
                <span>Exported in {(result.durationMs / 1000).toFixed(1)}s</span>
              </div>
              {endedEarlyAt && (
                <p className="mt-1 text-pretty text-[12px] text-[var(--text-secondary)]">
                  The recording stops or is damaged at this point, so the Short is {endedEarlyAt} long instead of {length}.
                </p>
              )}
            </div>
            <DismissButton label="Dismiss notification" onClick={onDismiss} />
          </div>

          <div className="mt-3 flex items-center gap-1.5">
            <button type="button" onClick={() => window.clip2short.showInFolder(result.outputPath)} className={actionBtn}>
              <FolderOpen className="size-3.5" strokeWidth={1.5} />
              <span>Show in folder</span>
            </button>
            <button type="button" disabled={copyState === 'copying'} onClick={handleCopy} className={actionBtn}>
              {copied ? <Check className="size-3.5 text-[var(--success)]" strokeWidth={1.75} /> : <Copy className="size-3.5" strokeWidth={1.5} />}
              <span aria-live="polite">{copied ? 'Copied' : copyState === 'copying' ? 'Copying…' : 'Copy file'}</span>
            </button>
          </div>
          {copyState === 'failed' && (
            <p role="alert" className="mt-2 text-pretty text-[12px] text-[var(--warning)]">
              Could not copy the file. Choose Show in folder to copy the saved video yourself.
            </p>
          )}
          <button
            type="button"
            onClick={onMakeAnother}
            className="mt-1 h-7 w-full rounded text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            Open another clip
          </button>
        </div>
      )}

      {error && showOutcome && (
        <div role="alert" className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-[var(--danger)]">Export failed</div>
            <p className="mt-0.5 max-h-28 overflow-y-auto text-pretty text-[12px] text-[var(--text-secondary)] [overflow-wrap:anywhere]">
              {error}
            </p>
            <div className="mt-2 flex flex-wrap gap-3 text-[12px]">
              {onRetry && (
                <>
                  <button type="button" className="hover:underline" onClick={onRetry}>Try again</button>
                  <button type="button" className="hover:underline" onClick={onPickFolder}>Change folder</button>
                </>
              )}
              <button type="button" className="hover:underline" onClick={() => window.clip2short.openErrorLog()}>Open log</button>
            </div>
          </div>
          <DismissButton label="Dismiss error" onClick={onDismiss} />
        </div>
      )}
    </div>
  )
}
