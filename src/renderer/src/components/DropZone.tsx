import { useState } from 'react'
import { AlertTriangle, FolderOpen, Info } from 'lucide-react'
import type { EngineCapabilities, JobProgress } from '@shared/types'
import { cn } from '@renderer/lib/cn'
import type { LibraryController } from '@renderer/lib/useLibrary'
import { RecentDrafts, type LocateDraft } from './RecentDrafts'
import { SampleRecording, SampleShort } from './SampleRecording'
import { JobProgressBar } from './StatusPrimitives'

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
  library: LibraryController
  libraryPanel?: React.ReactNode
  /** A library folder is chosen: its clips take the place of the sample */
  hasLibrary?: boolean
}

export function DropZone({
  capabilities, importProgress, errorMessage, onRetry, onPickFile, onLocate,
  onDropFile, onCancelImport, onRetryEngineCheck, isRetryingEngineCheck = false,
  library, libraryPanel, hasLibrary = false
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
    <div className="w-full">
      <JobProgressBar
        progress={importProgress}
        onCancel={onCancelImport}
        cancelLabel="Stop opening"
        stageClassName="text-[var(--text-secondary)]"
        pctClassName="text-[var(--text-primary)]"
        trackClassName="mt-2 h-1.5 bg-[var(--surface-raised)]"
        cancelWrapClassName={null}
        cancelButtonClassName="mt-3 text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
      />
    </div>
  )

  const engineWarning =
    capabilities && !capabilities.ffmpegFound
      ? 'Media engine (FFmpeg) is not installed yet. Reinstall Clip2Short or install the local LGPL media engine to import clips.'
      : capabilities?.ffmpegFound && capabilities.lgplStatus === 'gpl'
        ? "The installed FFmpeg build includes GPL or non-free components, which Clip2Short can't use. Reinstall Clip2Short to restore the bundled LGPL build."
        : null

  const alerts = (
    <>
      {errorMessage && (
        <div role="alert" className="flex w-full items-start gap-2 rounded-md border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-3 py-2 text-left text-[12px] text-[var(--text-primary)]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[var(--danger)]" strokeWidth={1.5} />
          <div className="min-w-0">
            <p className="font-medium">Could not open clip</p>
            <p className="text-pretty">{errorMessage}</p>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 whitespace-nowrap">
              <button type="button" className="hover:underline" onClick={onRetry}>Try again</button>
              <button type="button" className="hover:underline" onClick={onPickFile}>Choose another clip</button>
              <button type="button" className="hover:underline" onClick={() => window.clip2short.openErrorLog()}>Open log</button>
            </div>
          </div>
        </div>
      )}

      {engineWarning && (
        <div className="flex w-full items-start gap-2 rounded-md border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-3 py-2 text-left text-[12px] text-[var(--text-secondary)]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[var(--warning)]" strokeWidth={1.5} />
          <span className="text-pretty">{engineWarning}</span>
        </div>
      )}

      {capabilities?.ffmpegFound && capabilities.lgplStatus === 'unknown' && (
        <div className="flex w-full items-start gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] px-3 py-2 text-left text-[12px] text-[var(--text-secondary)]">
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
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
    },
    onDrop: handleDrop
  }

  return (
    <main {...dropHandlers} className="flex min-h-0 flex-1 bg-[var(--surface-backdrop)]">
      <aside className="flex w-72 shrink-0 flex-col gap-4 overflow-y-auto border-r border-[var(--border-hairline)] bg-[var(--surface-base)] p-3 [scrollbar-width:thin]">
        {importProgress ? progressBlock : (
          <button
            type="button"
            disabled={importBlocked}
            onClick={onPickFile}
            className="pressable flex h-9 shrink-0 items-center justify-center gap-2 rounded-md bg-[var(--accent)] text-[13px] font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <FolderOpen className="size-4" strokeWidth={1.5} />
            <span>Open recording</span>
            <kbd className="rounded bg-black/10 px-1.5 py-0.5 text-[12px] font-normal">Ctrl+O</kbd>
          </button>
        )}
        {alerts}
        <RecentDrafts pictures={library} disabled={importBlocked || !!importProgress} onOpen={onDropFile} onLocate={onLocate} />
        {!hasLibrary && libraryPanel && (
          <section aria-label="Library" className="shrink-0 border-[var(--border-hairline)] [section+&]:border-t [section+&]:pt-4">
            <h2 className="mb-1 text-[13px] font-semibold text-[var(--text-primary)]">Library</h2>
            {libraryPanel}
          </section>
        )}
      </aside>
      <div
        className={cn(
          'flex min-w-0 flex-1 flex-col border border-dashed',
          dragging ? 'border-[var(--accent)] bg-[var(--surface-raised)]' : 'border-transparent',
          hasLibrary ? 'px-4 pb-2 pt-3' : 'items-center justify-center-safe overflow-y-auto p-6'
        )}
      >
        {hasLibrary ? libraryPanel : (
          <div className="w-full max-w-[min(64rem,(100vh-16rem)*1.69)] shrink-0">
            <h1 className="text-balance text-[22px] font-semibold leading-tight text-[var(--text-primary)]">
              Drop a gameplay or stream clip
            </h1>
            <p className="mt-2 text-pretty text-[13px] text-[var(--text-secondary)]">
              Works with OBS .mkv, ShadowPlay, AMD ReLive, and Twitch clips. Your source file is never modified.
            </p>
            <div className="mt-6 grid grid-cols-[2fr_1fr] items-center gap-4 text-[12px] text-[var(--text-secondary)]" aria-hidden="true">
              <div>
                <p className="mb-2">Original</p>
                <SampleRecording className="w-full" />
              </div>
              <div>
                <p className="mb-2">Vertical preview</p>
                <SampleShort className="w-full rounded-md" />
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  )
}
