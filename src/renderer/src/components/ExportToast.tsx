import { useEffect, useState } from 'react'
import { Check, Copy, FolderOpen, X } from 'lucide-react'
import type { ExportResult, JobProgress } from '@shared/types'
import { formatFileSize, middleTruncateFilename } from '@shared/timecode'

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

export function ExportToast({
  sourceName, length, captions, onRetry, onPickFolder,
  progress,
  result,
  error,
  pendingCaptionsChoice,
  pendingStaleCaptionsChoice,
  onWaitForCaptionsExport,
  onExportWithoutCaptions,
  onUpdateCaptionsAndExport,
  onExportAnyway,
  onCancelPendingChoice,
  onCancel,
  onDismiss,
  onMakeAnother
}: ExportToastProps) {
  const [copyState, setCopyState] = useState<'idle' | 'copying' | 'copied' | 'failed'>('idle')
  const copied = copyState === 'copied'
  useEffect(() => {
    if (!copied) return
    const reset = setTimeout(() => setCopyState('idle'), 1800)
    return () => clearTimeout(reset)
  }, [copied])

  if (!progress && !result && !error && !pendingCaptionsChoice && !pendingStaleCaptionsChoice) {
    return null
  }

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

  const exportedFileName = result
    ? (result.outputPath.split(/[\\/]/).pop() ?? result.outputPath)
    : null

  return (
    <div className="pointer-events-auto w-full max-w-80 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-raised)] p-3 shadow-lg">
      {sourceName && (progress || result || error) && !pendingCaptionsChoice && !pendingStaleCaptionsChoice && (
        <p title={sourceName} className="mb-1 truncate text-[12px] text-[var(--text-secondary)]">
          From {middleTruncateFilename(sourceName, 36)}
        </p>
      )}
      {pendingStaleCaptionsChoice && !progress && !pendingCaptionsChoice && (
        <div role="group" aria-label="Caption options for export">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                {pendingStaleCaptionsChoice.rangeLabel ? 'Trim extends past captions' : 'Captions are on but not ready'}
              </div>
              <p className="mt-0.5 text-pretty text-[12px] tabular-nums text-[var(--text-secondary)]">
                {pendingStaleCaptionsChoice.rangeLabel
                  ? <>Captions only cover {pendingStaleCaptionsChoice.rangeLabel}.{' '}
                    {pendingStaleCaptionsChoice.hasManualEdits
                      ? 'Updating will replace your manual text edits.'
                      : 'Update captions for this trim before exporting?'}</>
                  : 'Generate captions for this Short or skip them for this export.'}
              </p>
            </div>
            <button
              type="button"
              aria-label="Cancel export"
              onClick={onCancelPendingChoice}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="size-3.5" strokeWidth={1.5} />
            </button>
          </div>

          <div className="mt-3 flex items-center gap-1.5">
            <button
              type="button"
              onClick={onUpdateCaptionsAndExport}
              className="pressable inline-flex h-7 flex-1 items-center justify-center rounded border border-[var(--border-strong)] bg-[var(--surface-base)] px-2 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              {pendingStaleCaptionsChoice.rangeLabel ? 'Update & Export' : 'Generate & Export'}
            </button>
            <button
              type="button"
              onClick={pendingStaleCaptionsChoice.rangeLabel ? onExportAnyway : onExportWithoutCaptions}
              className="pressable inline-flex h-7 flex-1 items-center justify-center rounded border border-[var(--border-hairline)] bg-transparent px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              {pendingStaleCaptionsChoice.rangeLabel ? 'Export anyway' : 'Skip Captions'}
            </button>
          </div>
        </div>
      )}
      {pendingCaptionsChoice && !progress && (
        <div>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                {pendingCaptionsChoice.waiting
                  ? 'Waiting for captions to finish…'
                  : 'Captions are still transcribing'}
              </div>
              <p className="mt-0.5 text-pretty text-[12px] tabular-nums text-[var(--text-secondary)]">
                {pendingCaptionsChoice.waiting
                  ? `Export will start automatically (${pendingCaptionsChoice.percent}%).`
                  : `Progress: ${pendingCaptionsChoice.percent}%. Wait to include them or export now without captions.`}
              </p>
            </div>
            <button
              type="button"
              aria-label="Cancel export"
              onClick={onCancelPendingChoice}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="size-3.5" strokeWidth={1.5} />
            </button>
          </div>

          {!pendingCaptionsChoice.waiting && (
            <div className="mt-3 flex items-center gap-1.5">
              <button
                type="button"
                onClick={onWaitForCaptionsExport}
                className="pressable inline-flex h-7 flex-1 items-center justify-center rounded border border-[var(--border-strong)] bg-[var(--surface-base)] px-2 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
              >
                Wait & Export
              </button>
              <button
                type="button"
                onClick={onExportWithoutCaptions}
                className="pressable inline-flex h-7 flex-1 items-center justify-center rounded border border-[var(--border-hairline)] bg-transparent px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              >
                Skip Captions
              </button>
            </div>
          )}
        </div>
      )}

      {progress && (() => {
        const pct = Math.max(0, Math.min(100, Math.round(progress.percent)))
        return (
          <div>
            <div className="flex min-w-0 items-center justify-between gap-2 text-[12px]">
              <span className="min-w-0 truncate font-medium text-[var(--text-primary)]">
                {progress.stage}
              </span>
              <span className="shrink-0 tabular-nums text-[var(--text-secondary)]">
                {pct}%
                {progress.etaSec !== null && progress.etaSec > 0 ? ` (${progress.etaSec}s left)` : ''}
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-base)]">
              <div className="h-full bg-[var(--accent)]" style={{ width: `${Math.max(4, pct)}%` }} />
            </div>
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                onClick={() => onCancel(progress.jobId)}
                className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
            </div>
          </div>
        )
      })()}

      {result && !progress && !pendingCaptionsChoice && !pendingStaleCaptionsChoice && (
        <div role="status">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-primary)]">
                <Check className="size-4 shrink-0 text-[var(--success)]" strokeWidth={1.75} />
                <span>Short exported</span>
              </div>
              {exportedFileName && (
                <div
                  title={result.outputPath}
                  className="mt-0.5 truncate text-[12px] text-[var(--text-secondary)]"
                >
                  {middleTruncateFilename(exportedFileName, 36)}
                </div>
              )}
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] tabular-nums text-[var(--text-muted)]">
                <span>{length} · {formatFileSize(result.sizeBytes)} · {captions}</span>
                <span>Exported in {(result.durationMs / 1000).toFixed(1)}s</span>
              </div>
            </div>
            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={onDismiss}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="size-3.5" strokeWidth={1.5} />
            </button>
          </div>

          <div className="mt-3 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => window.clip2short.showInFolder(result.outputPath)}
              className="pressable inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded bg-[var(--surface-base)] px-2 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              <FolderOpen className="size-3.5" strokeWidth={1.5} />
              <span>Show in folder</span>
            </button>
            <button
              type="button"
              disabled={copyState === 'copying'}
              onClick={handleCopy}
              className="pressable inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded bg-[var(--surface-base)] px-2 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              {copied ? (
                <Check className="size-3.5 text-[var(--success)]" strokeWidth={1.75} />
              ) : (
                <Copy className="size-3.5" strokeWidth={1.5} />
              )}
              <span aria-live="polite">{copied ? 'Copied' : copyState === 'copying' ? 'Copying…' : 'Copy file'}</span>
            </button>
          </div>
          {copyState === 'failed' && (
            <p role="alert" className="mt-2 text-pretty text-[12px] text-[var(--warning)]">
              Could not copy the file. Choose Show in folder to copy the saved video yourself.
            </p>
          )}
          <button type="button" onClick={onMakeAnother}
            className="mt-1 h-7 w-full rounded text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]">
            Open another clip
          </button>
        </div>
      )}

      {error && !progress && !pendingCaptionsChoice && !pendingStaleCaptionsChoice && (
        <div role="alert" className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-[var(--danger)]">Export failed</div>
            <p className="mt-0.5 max-h-28 overflow-y-auto text-pretty text-[12px] text-[var(--text-secondary)] [overflow-wrap:anywhere]">
              {error}
            </p>
            <div className="mt-2 flex flex-wrap gap-3 text-[12px]">
              {onRetry && <>
                <button type="button" className="hover:underline" onClick={onRetry}>Try again</button>
                <button type="button" className="hover:underline" onClick={onPickFolder}>Change folder</button>
              </>}
              <button type="button" className="hover:underline" onClick={() => window.clip2short.openErrorLog()}>Open log</button>
            </div>
          </div>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={onDismiss}
            className="inline-flex size-6 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
          >
            <X className="size-3.5" strokeWidth={1.5} />
          </button>
        </div>
      )}
    </div>
  )
}
