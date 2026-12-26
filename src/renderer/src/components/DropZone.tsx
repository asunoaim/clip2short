import { useRef, useState } from 'react'
import { AlertTriangle, FolderOpen, Info } from 'lucide-react'
import type { EngineCapabilities, JobProgress } from '@shared/types'
import { cn } from '@renderer/lib/cn'
import { navigateOptions } from '@renderer/lib/editorKeys'
import type { LibraryController } from '@renderer/lib/useLibrary'
import { HOME_TILES } from './LibraryPanel'
import { RecentDrafts, type LocateDraft } from './RecentDrafts'
import { SampleRecording } from './SampleRecording'
import { JobProgressBar, panelTab } from './StatusPrimitives'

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
  renderLibrary: (variant: 'start' | 'latest', onHome?: () => void) => React.ReactNode
  /** A library folder is chosen: Home shows its newest clips */
  hasLibrary?: boolean
}

export function DropZone({
  capabilities, importProgress, errorMessage, onRetry, onPickFile, onLocate,
  onDropFile, onCancelImport, onRetryEngineCheck, isRetryingEngineCheck = false,
  library, renderLibrary, hasLibrary = false
}: DropZoneProps) {
  const [dragging, setDragging] = useState(false)
  const [tab, setTab] = useState<'recordings' | 'drafts'>('recordings')
  const [wholeFolder, setWholeFolder] = useState(false)
  const [allDrafts, setAllDrafts] = useState(false)
  const [draftCount, setDraftCount] = useState(0)
  const returnedRef = useRef(false)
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

      {engineWarning && (
        <div className="mt-5 flex w-full items-start gap-2 rounded-md border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-3 py-2 text-left text-[12px] text-[var(--text-secondary)]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[var(--warning)]" strokeWidth={1.5} />
          <span className="text-pretty">{engineWarning}</span>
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
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
    },
    onDrop: handleDrop
  }

  const { listing } = library
  const clipCount = (listing.offset ?? 0) + listing.clips.length + listing.moreClips
  const draftProps = { pictures: library, disabled: importBlocked || !!importProgress, onOpen: onDropFile, onLocate }

  if (hasLibrary && wholeFolder) {
    return (
      <main {...dropHandlers} className={cn('flex min-h-0 flex-1 flex-col items-center bg-[var(--surface-backdrop)] px-6 pt-4', dragging && 'outline-1 -outline-offset-8 outline-dashed outline-[var(--accent)]')}>
        <div className="flex min-h-0 w-full max-w-6xl flex-1 flex-col">
          <div className="shrink-0 *:mb-4 *:mt-0">{progressBlock}{alerts}</div>
          {renderLibrary('start', () => {
            returnedRef.current = true
            setWholeFolder(false)
          })}
        </div>
      </main>
    )
  }

  const showAllButton = 'pressable ml-auto rounded px-1 text-[13px] text-[var(--accent)] hover:text-[var(--accent-hover)]'

  return (
    <main {...dropHandlers} className="flex min-h-0 flex-1 flex-col items-center justify-center-safe overflow-y-auto bg-[var(--surface-backdrop)] p-6 *:shrink-0">
      <div
        className={cn(
          'flex w-full max-w-5xl items-center gap-10 rounded-xl border border-dashed p-6 xl:gap-14',
          dragging ? 'border-[var(--accent)] bg-[var(--surface-raised)]' : 'border-transparent'
        )}
      >
        <div className="flex min-w-0 flex-1 flex-col items-start">
          <h1 className="text-balance text-[26px] font-semibold leading-tight text-[var(--text-primary)]">
            Drop a gameplay or stream clip
          </h1>
          <p className="mt-3 max-w-sm text-pretty text-[14px] text-[var(--text-secondary)]">
            Works with OBS .mkv, ShadowPlay, AMD ReLive, and Twitch clips. Your source file is never modified.
          </p>
          {importProgress ? progressBlock : (
            <button
              type="button"
              disabled={importBlocked}
              onClick={onPickFile}
              className="pressable mt-6 inline-flex h-9 items-center gap-2 rounded-md bg-[var(--accent)] px-4 text-[14px] font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <FolderOpen className="size-4" strokeWidth={1.5} />
              <span>Open recording</span>
              <kbd className="ml-1 rounded bg-black/10 px-1.5 py-0.5 text-[12px] font-normal">Ctrl+O</kbd>
            </button>
          )}
          {alerts}
        </div>
        <SampleRecording className="w-[54%] shrink-0" />
      </div>
      <div className="mt-4 flex w-full max-w-5xl flex-col px-6 *:max-w-none">
        {hasLibrary ? (
          <>
            <div className="mb-3 flex h-9 shrink-0 border-b border-[var(--border-hairline)]">
              <div role="tablist" aria-label="Clips on Home" onKeyDown={navigateOptions} className="flex gap-5">
                {(['recordings', 'drafts'] as const).map((id) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    tabIndex={tab === id ? 0 : -1}
                    aria-selected={tab === id}
                    onClick={() => {
                      returnedRef.current = false
                      setTab(id)
                    }}
                    className={cn(panelTab, 'text-[13px]')}
                  >
                    {id === 'recordings' ? 'Recordings' : 'Drafts'}
                  </button>
                ))}
              </div>
              {tab === 'recordings' && (
                <button type="button" autoFocus={returnedRef.current} onClick={() => setWholeFolder(true)} className={showAllButton}>
                  {clipCount > 0 ? `Show all ${clipCount.toLocaleString()}` : 'Show folder'}
                </button>
              )}
              {tab === 'drafts' && draftCount > HOME_TILES && (
                <button type="button" aria-expanded={allDrafts} onClick={() => setAllDrafts(!allDrafts)} className={showAllButton}>
                  {allDrafts ? 'Show fewer' : `Show all ${draftCount}`}
                </button>
              )}
            </div>
            {/* One row's height, so switching tabs doesn't move the page */}
            <div className="min-h-[180px]">
              {tab === 'recordings'
                ? renderLibrary('latest')
                : <RecentDrafts tiles all={allDrafts} onCount={setDraftCount} {...draftProps} />}
            </div>
          </>
        ) : (
          <>
            <RecentDrafts {...draftProps} />
            <div className="mt-3 w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-base)] px-4 py-3">
              {renderLibrary('start')}
            </div>
          </>
        )}
      </div>
    </main>
  )
}
