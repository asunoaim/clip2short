import { memo } from 'react'
import { ExportDetails, type ExportDetailsProps } from './ExportDetails'
import { UpdateButton } from './UpdateButton'
import { ChevronDown, Download, FolderOpen, Keyboard, Redo2, Undo2 } from 'lucide-react'
import appIcon from '../../../../assets/icon.svg'
import { Tooltip } from '@base-ui/react/tooltip'
import { cn } from '@renderer/lib/cn'

interface TitleBarProps {
  updateBlocked: string | null
  shortName: string
  shortCount: number
  shortsDisabled: boolean
  onShorts: () => void
  fileName: string | null
  draftStatus: 'saving' | 'saved' | 'failed' | null
  canUndo: boolean
  canRedo: boolean
  details?: ExportDetailsProps
  canExport: boolean
  isExporting: boolean
  onShortcuts: (event: React.MouseEvent<HTMLButtonElement>) => void
  onOpenClip: () => void
  onHome: () => void
  homeBlocked: string | null
  onRetrySave?: () => void
  onUndo: () => void
  onRedo: () => void
  onExport: () => void
}

function IconHintButton({
  label,
  shortcut,
  disabled,
  onClick,
  children
}: {
  label: string
  shortcut?: string
  disabled?: boolean
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void
  children: React.ReactNode
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        type="button"
        aria-label={label}
        render={<button disabled={disabled} />}
        aria-disabled={disabled}
        onClick={disabled ? undefined : onClick}
        className={cn(
          'titlebar-no-drag pressable inline-flex size-6 shrink-0 items-center justify-center rounded text-[var(--text-secondary)]',
          'hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] aria-disabled:pointer-events-none aria-disabled:opacity-35'
        )}
      >
        {children}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner sideOffset={6} className="z-50">
          <Tooltip.Popup className="flex items-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] px-2 py-1 text-[12px] text-[var(--text-primary)] shadow-md">
            <span>{label}</span>
            {shortcut && (
              <kbd className="rounded border border-[var(--border-strong)] bg-[var(--surface-base)] px-1 py-0.5 text-[12px] tabular-nums text-[var(--text-secondary)]">
                {shortcut}
              </kbd>
            )}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

export const TitleBar = memo(function TitleBar({
  updateBlocked,
  shortName, shortCount, shortsDisabled, onShorts,
  fileName,
  draftStatus,
  canUndo,
  canRedo,
  canExport, details,
  isExporting,
  onShortcuts,
  onOpenClip, onHome, homeBlocked, onRetrySave,
  onUndo,
  onRedo,
  onExport
}: TitleBarProps) {
  const characters = Array.from(fileName ?? '')
  return (
    <header className="titlebar-drag flex h-[40px] shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--surface-base)] pl-3 pr-[148px]">
      <div className="flex min-w-0 items-center gap-1.5">
        <div className="flex shrink-0 items-center gap-1.5 pr-1">
          <img src={appIcon} width={22} height={22} alt="" draggable={false} className="shrink-0" />
          <span className={cn('text-[13px] font-semibold text-[var(--text-primary)]', fileName && 'max-xl:sr-only')}>Clip2Short</span>
        </div>

        <div className="h-3.5 w-px bg-[var(--border-hairline)]" />

        {fileName && (
          <button type="button" onClick={onHome} disabled={Boolean(homeBlocked)}
            title={homeBlocked ?? 'Recent drafts and full library'}
            className="titlebar-no-drag h-6 shrink-0 rounded px-1.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] disabled:opacity-50">
            Home
          </button>
        )}

        <IconHintButton label="Open clip" shortcut="Ctrl+O" onClick={onOpenClip}>
          <FolderOpen className="size-4" strokeWidth={1.5} />
        </IconHintButton>

        <IconHintButton label="Undo" shortcut="Ctrl+Z" disabled={!canUndo} onClick={onUndo}>
          <Undo2 className="size-4" strokeWidth={1.5} />
        </IconHintButton>

        <IconHintButton label="Redo" shortcut="Ctrl+Shift+Z" disabled={!canRedo} onClick={onRedo}>
          <Redo2 className="size-4" strokeWidth={1.5} />
        </IconHintButton>

        {fileName && (
          <Tooltip.Root>
            <Tooltip.Trigger render={<span role="group" tabIndex={0} />}
              aria-label={fileName}
              className="ml-1 flex min-w-0 max-w-[300px] overflow-hidden whitespace-nowrap text-[12px] text-[var(--text-secondary)]">
              <span className="truncate">{characters.slice(0, -12).join('')}</span>
              {/* Place any second ellipsis before the suffix so the extension stays visible. */}
              <span dir="rtl" className="max-w-full shrink-0 truncate">
                <bdi dir="ltr">{characters.slice(-12).join('')}</bdi>
              </span>
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Positioner side="bottom" sideOffset={8} className="z-50">
                <Tooltip.Popup className="max-w-96 rounded border border-[var(--border-strong)] bg-[var(--surface-raised)] px-2 py-1 text-[12px] text-[var(--text-primary)] [overflow-wrap:anywhere]">
                  {fileName}
                </Tooltip.Popup>
              </Tooltip.Positioner>
            </Tooltip.Portal>
          </Tooltip.Root>
        )}
        <span
          role="status"
          className={cn('shrink-0 text-[12px]', draftStatus === 'failed'
            ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]')}
        >
          {draftStatus === 'failed' ? 'Draft not saved' : draftStatus === 'saving'
            ? 'Saving draft…' : draftStatus === 'saved' ? 'Draft saved' : ''}
        </span>
        {draftStatus === 'failed' && onRetrySave && (
          <button type="button" onClick={onRetrySave}
            className="titlebar-no-drag h-6 shrink-0 rounded border border-[var(--border-strong)] px-1.5 text-[12px] hover:bg-[var(--surface-hover)]">
            Retry saving
          </button>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <UpdateButton compact={Boolean(fileName)} blocked={updateBlocked} />
        <IconHintButton label="Keyboard shortcuts" shortcut="?" onClick={onShortcuts}>
          <Keyboard className="size-4" strokeWidth={1.5} />
        </IconHintButton>
        {fileName && (
          <button type="button" onClick={onShorts} aria-haspopup="dialog"
            aria-label={`Manage Shorts (${shortCount}). Editing ${shortName}`} disabled={!canExport || shortsDisabled}
            title={!canExport ? 'Shorts will be available when playback is ready' : shortsDisabled ? 'Wait for the current job to finish' : `Manage Shorts. Ctrl+E exports ${shortName}.`}
            className="titlebar-no-drag xl:mr-2 flex h-6 items-center gap-2 rounded border border-[var(--border-strong)] px-2 text-[12px] hover:bg-[var(--surface-hover)] disabled:opacity-50">
            <span><span className="max-xl:hidden">Manage </span>Shorts ({shortCount})</span>
            <span className="max-w-20 truncate text-[var(--text-secondary)] xl:max-w-28">{shortName}</span>
            <ChevronDown size={14} strokeWidth={1.5} aria-hidden="true" />
          </button>
        )}
        {fileName && (
          <div className="flex items-center" title={canExport ? undefined : 'Export will be available when playback is ready'}>
            <button
              type="button"
              disabled={!canExport || isExporting}
              title={`Ctrl+E exports ${shortName}`}
              onClick={onExport}
              className={cn(
                'titlebar-no-drag pressable inline-flex h-6 items-center gap-1.5 rounded-l px-2.5 text-[12px] font-medium',
                'bg-[var(--accent)] text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]',
                'disabled:pointer-events-none disabled:opacity-50'
              )}
            >
              <Download className="size-3.5" strokeWidth={1.5} />
              <span>{isExporting ? 'Exporting…' : 'Export Short'}</span>
            </button>
            {details && <ExportDetails {...details} />}
          </div>
        )}
      </div>
    </header>
  )
})
