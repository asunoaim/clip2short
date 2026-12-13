import { RecentDrafts, type LocateDraft } from './RecentDrafts'
import { useState } from 'react'
import { AlertTriangle, Film, FolderOpen, Info } from 'lucide-react'
import type { EngineCapabilities, JobProgress } from '@shared/types'
import { formatEncoderLabel } from '@shared/ffmpeg-args'
import { cn } from '@renderer/lib/cn'

interface DropZoneProps {
  capabilities: EngineCapabilities | null
  importProgress: JobProgress | null
  errorMessage: string | null
  onRetry: () => void
  onLocate: LocateDraft
  onPickFile: () => void
  onDropFile: (filePath: string, skipped?: number) => void
  onCancelImport: (jobId: string) => void
  onRetryEngineCheck?: () => void
  isRetryingEngineCheck?: boolean
  libraryPanel?: React.ReactNode
  /** A library folder is chosen: its clips get the window and the drop card becomes a strip */
  hasLibrary?: boolean
}

function LayoutPreviewThumb({ label, kind }: { label: string; kind: 'split' | 'blur' | 'full' }) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="flex h-16 w-9 flex-col overflow-hidden rounded border border-[var(--border-hairline)] bg-[var(--surface-base)] p-0.5">
        {kind === 'split' && (
          <>
            <div className="h-[34%] w-full rounded-[2px] bg-[var(--facecam)]/30" />
            <div className="mt-0.5 w-full flex-1 rounded-[2px] bg-[var(--accent)]/30" />
          </>
        )}
        {kind === 'blur' && (
          <div className="flex h-full w-full items-center justify-center rounded-[2px] bg-[var(--surface-raised)]">
            <div className="h-5 w-full bg-[var(--accent)]/35" />
          </div>
        )}
        {kind === 'full' && <div className="h-full w-full rounded-[2px] bg-[var(--accent)]/30" />}
      </div>
      <span className="text-[12px] text-[var(--text-muted)]">{label}</span>
    </div>
  )
}

export function DropZone({
  capabilities,
  importProgress,
  errorMessage, onRetry,
  onPickFile, onLocate,
  onDropFile,
  onCancelImport,
  onRetryEngineCheck,
  isRetryingEngineCheck = false,
  libraryPanel,
  hasLibrary = false
}: DropZoneProps) {
  const [dragging, setDragging] = useState(false)
  const importBlocked = !capabilities || !capabilities.ffmpegFound || !capabilities.lgplVerified

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
    if (importBlocked) return
    const file = e.dataTransfer.files?.[0]
    if (!file) return
    const path = window.clip2short.getPathForFile(file)
    if (path) onDropFile(path, e.dataTransfer.files.length - 1)
  }

  const progressBlock = importProgress && (
    <div className="mt-6 w-full max-w-xs">
      <div className="flex min-w-0 items-center justify-between gap-2 text-[12px]">
        <span className="min-w-0 truncate text-[var(--text-secondary)]">
          {importProgress.stage}
        </span>
        <span className="shrink-0 tabular-nums text-[var(--text-primary)]">
          {Math.max(0, Math.min(100, Math.round(importProgress.percent)))}%
        </span>
      </div>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-raised)]">
        <div
          className="h-full bg-[var(--accent)]"
          style={{ width: `${Math.max(4, Math.min(100, importProgress.percent))}%` }}
        />
      </div>
      <button
        type="button"
        onClick={() => onCancelImport(importProgress.jobId)}
        className="mt-3 text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
      >
        Stop opening
      </button>
    </div>
  )

  const alerts = (
    <>
      {errorMessage && (
        <div role="alert" className="mt-6 flex w-full items-start gap-2 rounded-md border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-3 py-2 text-left text-[12px] text-[var(--text-primary)]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[var(--danger)]" strokeWidth={1.5} />
          <div className="min-w-0">
            <p className="font-medium">Could not open clip</p>
            <p className="text-pretty">{errorMessage}</p>
            <div className="mt-2 flex gap-3">
              <button type="button" className="hover:underline" onClick={onRetry}>Try again</button>
              <button type="button" className="hover:underline" onClick={onPickFile}>Choose another clip</button>
              <button type="button" className="hover:underline" onClick={() => window.clip2short.openErrorLog()}>Open log</button>
            </div>
          </div>
        </div>
      )}

      {capabilities && !capabilities.ffmpegFound && (
        <div className="mt-5 flex w-full items-start gap-2 rounded-md border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-3 py-2 text-left text-[12px] text-[var(--text-secondary)]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[var(--warning)]" strokeWidth={1.5} />
          <span className="text-pretty">
            Media engine (FFmpeg) is not installed yet. Reinstall Clip2Short or install the local LGPL media engine to import clips.
          </span>
        </div>
      )}

      {capabilities?.ffmpegFound && capabilities.lgplStatus === 'gpl' && (
        <div className="mt-5 flex w-full items-start gap-2 rounded-md border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-3 py-2 text-left text-[12px] text-[var(--text-secondary)]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[var(--warning)]" strokeWidth={1.5} />
          <span className="text-pretty">
            The installed FFmpeg build includes GPL or non-free components, which Clip2Short can't use. Reinstall Clip2Short to restore the bundled LGPL build.
          </span>
        </div>
      )}

      {capabilities?.ffmpegFound && capabilities.lgplStatus === 'unknown' && (
        <div className="mt-5 flex w-full items-start gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] px-3 py-2 text-left text-[12px] text-[var(--text-secondary)]">
          <Info className="mt-0.5 size-4 shrink-0 text-[var(--text-muted)]" strokeWidth={1.5} />
          <div className="min-w-0 flex-1">
            <p className="text-pretty">
              Still checking the media engine. Right after install, antivirus software can take a moment to scan it.
            </p>
            {onRetryEngineCheck && (
              <button
                type="button"
                disabled={isRetryingEngineCheck}
                onClick={onRetryEngineCheck}
                className="pressable mt-2 inline-flex h-7 items-center rounded border border-[var(--border-strong)] bg-[var(--surface-base)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-45"
              >
                {isRetryingEngineCheck ? 'Checking…' : 'Check again'}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  )

  const dropHandlers = {
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault()
      if (!importBlocked && !dragging) setDragging(true)
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        setDragging(false)
      }
    },
    onDrop: handleDrop
  }

  const drafts = <RecentDrafts disabled={importBlocked || !!importProgress} onOpen={onDropFile} onLocate={onLocate} />

  if (hasLibrary) {
    return (
      <main
        {...dropHandlers}
        className="flex min-h-0 flex-1 flex-col bg-[var(--surface-backdrop)] px-4 pb-2 pt-4"
      >
        <div
          className={cn(
            'mb-4 flex min-h-14 shrink-0 items-center justify-between gap-4 rounded-lg border border-dashed px-4 py-2',
            dragging
              ? 'border-[var(--accent)] bg-[var(--surface-raised)]'
              : 'border-[var(--border-strong)]'
          )}
        >
          {importProgress ? (
            <div className="flex min-w-0 flex-1 items-center [&>div]:mt-0">{progressBlock}</div>
          ) : (
            <>
              <p className="min-w-0 text-pretty text-[13px] text-[var(--text-secondary)]">
                Drop one recording here or open a clip from the library.
              </p>
              <button
                type="button"
                disabled={importBlocked}
                onClick={onPickFile}
                className="pressable inline-flex h-8 shrink-0 items-center gap-2 rounded-md bg-[var(--accent)] px-3 text-[13px] font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <FolderOpen className="size-4" strokeWidth={1.5} />
                <span>Open recording</span>
                <kbd className="rounded bg-black/10 px-1.5 py-0.5 text-[12px] font-normal">Ctrl+O</kbd>
              </button>
            </>
          )}
        </div>
        <div className="shrink-0 *:mb-4 *:mt-0">{alerts}</div>
        {drafts}
        {libraryPanel}
      </main>
    )
  }

  return (
    <main
      {...dropHandlers}
      className="flex min-h-0 flex-1 flex-col items-center justify-center-safe overflow-y-auto bg-[var(--surface-backdrop)] p-6 *:shrink-0"
    >
      <div
        className={cn(
          'flex w-full max-w-lg flex-col items-center rounded-xl border border-dashed px-8 py-10 text-center',
          dragging
            ? 'border-[var(--accent)] bg-[var(--surface-raised)]'
            : 'border-[var(--border-strong)] bg-[var(--surface-base)]'
        )}
      >
        <div className="mb-4 flex size-11 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-raised)]">
          <Film className="size-5 text-[var(--text-secondary)]" strokeWidth={1.5} />
        </div>

        <h1 className="text-balance text-[15px] font-semibold text-[var(--text-primary)]">
          Drop a gameplay or stream clip
        </h1>
        <p className="mt-1.5 max-w-sm text-pretty text-[13px] text-[var(--text-secondary)]">
          Works with OBS .mkv, ShadowPlay, AMD ReLive, and Twitch clips. Your source file is never modified.
        </p>

        {importProgress ? (
          progressBlock
        ) : (
          <button
            type="button"
            disabled={importBlocked}
            onClick={onPickFile}
            className="pressable mt-6 inline-flex h-9 items-center gap-2 rounded-md bg-[var(--accent)] px-4 text-[13px] font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <FolderOpen className="size-4" strokeWidth={1.5} />
            <span>Open recording</span>
            <kbd className="ml-1 rounded bg-black/10 px-1.5 py-0.5 text-[12px] font-normal">Ctrl+O</kbd>
          </button>
        )}

        <div className="mt-8 flex items-center gap-7 opacity-85">
          <LayoutPreviewThumb label="Cam Split" kind="split" />
          <LayoutPreviewThumb label="Blur Fill" kind="blur" />
          <LayoutPreviewThumb label="Full Vertical" kind="full" />
        </div>

        {alerts}
      </div>

      {drafts}
      {libraryPanel && (
        <div className="mt-3 w-full max-w-lg rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-base)] px-4 py-3">
          {libraryPanel}
        </div>
      )}

      {capabilities?.ffmpegFound && (
        <div className="mt-3 flex items-center gap-4 text-[12px] text-[var(--text-muted)]">
          <span>Encoder: {formatEncoderLabel(capabilities.selectedEncoder)}</span>
          <span className={capabilities.lgplStatus === 'gpl' ? 'text-[var(--warning)]' : undefined}>
            {capabilities.lgplStatus === 'verified'
              ? 'LGPL build verified'
              : capabilities.lgplStatus === 'gpl'
                ? 'LGPL check failed'
                : 'LGPL check pending'}
          </span>
        </div>
      )}
    </main>
  )
}
