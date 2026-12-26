import { memo, useEffect, useRef } from 'react'
import { ArrowLeft, Folder, FolderOpen, RotateCw } from 'lucide-react'
import { MAX_LISTED_CLIPS, type LibraryClip, type LibraryThumb } from '@shared/library'
import { formatCompactDuration, formatFileSize } from '@shared/timecode'
import { cn } from '@renderer/lib/cn'
import { basename } from '@renderer/lib/editorKeys'
import { Notice } from './StatusPrimitives'
import { useThumbOnScreen, type LibraryController } from '@renderer/lib/useLibrary'

interface LibraryPanelProps {
  library: LibraryController
  /** Path of the recording open in the editor */
  openPath: string | null
  /** The rail is 160px wide, `start` has the whole window and `latest` is one row on Home */
  variant: 'rail' | 'start' | 'latest'
  /** Leaves the whole folder and returns to Home */
  onHome?: () => void
  disabled?: boolean
}

const textButton =
  'pressable inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded border border-[var(--border-hairline)] px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'

const iconButton =
  'pressable inline-flex size-6 shrink-0 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'

const day = { day: 'numeric', month: 'short' } as const
const time = { hour: 'numeric', minute: '2-digit' } as const
const dates = [
  [new Intl.DateTimeFormat(undefined, day), new Intl.DateTimeFormat(undefined, { ...day, ...time })],
  [new Intl.DateTimeFormat(undefined, { ...day, year: 'numeric' }), new Intl.DateTimeFormat(undefined, { ...day, year: 'numeric', ...time })]
] as const
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** Leaves out the year when it is the current one */
export function formatDate(ms: number, withTime = false): string {
  const date = new Date(ms)
  return dates[date.getFullYear() === new Date().getFullYear() ? 0 : 1][withTime ? 1 : 0].format(date)
}

/** Home shows this many clips or drafts in its one row */
export const HOME_TILES = 4
export const homeRow = '-mx-1 grid grid-cols-4 gap-3'

/** Shortens the middle, so names that differ only at the end stay apart */
export function TileName({ name }: { name: string }) {
  const chars = Array.from(name)
  return (
    <span className="mt-1 flex w-full whitespace-pre text-[12px] text-[var(--text-primary)] group-focus-visible:hidden" aria-hidden="true">
      {/* Not `truncate`: its nowrap drops a space where the name splits */}
      <span className="overflow-hidden text-ellipsis">{chars.slice(0, -9).join('')}</span>
      <span className="shrink-0">{chars.slice(-9).join('')}</span>
    </span>
  )
}

/** Memoized: the panel re-renders with every crop drag and time update of the editor */
const ClipTile = memo(function ClipTile({
  clip,
  thumb,
  open,
  inEditor,
  disabled,
  onOpen,
  onWantThumb
}: {
  clip: LibraryClip
  thumb: LibraryThumb | null | undefined
  open: boolean
  /** Brackets mark the open recording here. On Home nothing is open, so they follow the pointer. */
  inEditor: boolean
  disabled: boolean
  onOpen: (clip: LibraryClip) => void
  onWantThumb: (key: string, wanted: boolean) => void
}) {
  const ref = useRef<HTMLLIElement | null>(null)
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [open])
  useThumbOnScreen(ref, clip.key, onWantThumb)

  return (
    <li ref={ref} className="min-w-0">
      <button
        type="button"
        disabled={disabled}
        aria-current={open ? 'true' : undefined}
        title={`${clip.name}\n${fullDate.format(clip.mtimeMs)}, ${formatFileSize(clip.sizeBytes)}`}
        onClick={() => {
          if (!open) onOpen(clip)
        }}
        className={cn(
          'group flex w-full min-w-0 flex-col rounded-md focus-visible:-outline-offset-2 border p-1 text-left disabled:opacity-45',
          'border-transparent',
          open ? 'bg-[var(--accent)]/12' : inEditor && 'enabled:hover:bg-[var(--surface-hover)]'
        )}
      >
        <span className={cn('relative block aspect-video w-full rounded-md bg-[var(--surface-raised)]', open ? 'bracket-tile bracket-open' : !inEditor && 'bracket-tile')}>
          {thumb === null && <span className="grid h-full place-items-center text-[12px] text-[var(--warning)]">Can’t read preview</span>}
          {thumb && <img src={thumb.image} alt="" draggable={false} className="absolute inset-0 size-full rounded-md object-cover" />}
          {thumb && thumb.durationSec > 0 && (
            <span className="absolute bottom-1 right-1 rounded bg-[var(--surface-base)] px-1 py-0.5 text-[12px] leading-none tabular-nums text-[var(--text-primary)]">
              {formatCompactDuration(thumb.durationSec)}
            </span>
          )}
        </span>
        <TileName name={clip.name} />
        <span className="sr-only text-[12px] [overflow-wrap:anywhere] group-focus-visible:not-sr-only group-focus-visible:mt-1">{clip.name}</span>
        <span className="flex w-full items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
          <span className="min-w-0 truncate tabular-nums">{formatDate(clip.mtimeMs)}</span>
          {(open || clip.mark) && (
            <span className="shrink-0 text-[var(--text-secondary)]">
              {open ? 'Open' : clip.mark === 'exported' ? 'Exported' : 'Edited'}
            </span>
          )}
        </span>
      </button>
    </li>
  )
})

export function LibraryPanel({ library, openPath, variant, onHome, disabled = false }: LibraryPanelProps) {
  const { listing, loading, notice, thumbs, setVisible } = library
  const start = variant !== 'rail'
  const latest = variant === 'latest'

  useEffect(() => {
    setVisible(true)
    return () => setVisible(false)
  }, [setVisible])

  // The editor's list may be on an older page; Home always shows the newest clips
  const { goToPage } = library
  const older = latest && (listing.offset ?? 0) > 0
  useEffect(() => {
    if (older) goToPage(0)
  }, [older, goToPage])

  if (!listing.folder && latest) {
    return <p className="text-pretty text-[12px] text-[var(--text-muted)]">Choose a folder to see its recordings here.</p>
  }
  if (!listing.folder) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-pretty text-left text-[12px] text-[var(--text-secondary)]">
          Choose a folder to see its recordings here.
        </p>
        <button type="button" onClick={library.pickFolder} className={textButton}>
          <FolderOpen className="size-3.5" strokeWidth={1.5} />
          Browse folder
        </button>
      </div>
    )
  }

  const { subpath, folders, clips, hiddenExports, offset = 0, moreClips, error } = listing
  const page = offset / MAX_LISTED_CLIPS
  const last = offset + clips.length
  const count = last + moreClips
  const paged = count > MAX_LISTED_CLIPS
  const rootName = basename(listing.folder)
  const here = subpath[subpath.length - 1] ?? rootName
  const message =
    notice ??
    (error === 'missing'
      ? 'Folder not found'
      : error === 'unreadable'
        ? "This folder can't be read"
        : null)
  const exportsLine =
    hiddenExports > 0
      ? library.showExports
        ? 'Hide exports'
        : `Show exports (${hiddenExports.toLocaleString()})`
      : null

  const folderList = folders.length > 0 && (
    <ul
      className={cn(
        'mt-2 flex shrink-0 overflow-y-auto',
        start ? 'max-h-24 flex-wrap gap-1.5' : 'max-h-32 flex-col'
      )}
    >
      {folders.map((name) => (
        <li key={name} className="min-w-0 max-w-full">
          <button
            type="button"
            title={name}
            onClick={() => library.openFolder([...subpath, name])}
            className={cn(
              'pressable flex w-full min-w-0 items-center gap-1.5 rounded text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]',
              start ? 'h-7 max-w-60 border border-[var(--border-hairline)] px-2' : 'h-8 px-1'
            )}
          >
            <Folder className="size-3.5 shrink-0" strokeWidth={1.5} />
            <span className="truncate">{name}</span>
          </button>
        </li>
      ))}
    </ul>
  )
  const tile = (clip: LibraryClip) => (
    <ClipTile
      key={clip.key}
      clip={clip}
      thumb={thumbs.get(clip.key)}
      open={openPath !== null && clip.path.toLowerCase() === openPath.toLowerCase()}
      inEditor={!start}
      disabled={disabled}
      onOpen={library.openClip}
      onWantThumb={library.wantThumb}
    />
  )

  if (latest) {
    return (
      <div className="text-[12px]">
        {message && (
          <Notice className="mb-2">{message}</Notice>
        )}
        {error ? (
          <button type="button" onClick={library.pickFolder} className={textButton}>Change folder</button>
        ) : clips.length > 0 ? (
          <ul className={homeRow}>{clips.slice(0, HOME_TILES).map(tile)}</ul>
        ) : (
          <>
            <p className="text-pretty text-[var(--text-muted)]">
              {loading ? 'Reading folder…' : folders.length > 0 ? 'Choose a folder to see its recordings.' : 'No recordings in this folder'}
            </p>
            {folderList}
          </>
        )}
      </div>
    )
  }

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col">
      <div className={cn('flex shrink-0 items-center', start ? 'gap-2' : 'gap-1')}>
        {(subpath.length > 0 || onHome) && (
          <button
            type="button"
            autoFocus={onHome !== undefined}
            aria-label={subpath.length > 0 ? 'Back to the folder above' : 'Back to Home'}
            title={subpath.length > 0 ? 'Back to the folder above' : 'Back to Home'}
            onClick={() => (subpath.length > 0 ? library.openFolder(subpath.slice(0, -1)) : onHome?.())}
            className={cn(iconButton, '-ml-1')}
          >
            <ArrowLeft className="size-3.5" strokeWidth={1.5} />
          </button>
        )}
        <span
          title={[listing.folder, ...subpath].join('\\')}
          className={cn(
            'min-w-0 truncate font-medium text-[var(--text-primary)]',
            start ? 'text-[15px] font-semibold' : 'text-[12px]'
          )}
        >
          {here}
        </span>
        {start && exportsLine && (
          <button
            type="button"
            onClick={library.toggleExports}
            className="pressable ml-2 h-6 rounded px-1.5 text-[12px] text-[var(--accent)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            {exportsLine}
          </button>
        )}
        <span className="ml-auto flex shrink-0 gap-1">
          {(
            [
              ['Refresh', library.refresh, RotateCw, ''],
              ['Change folder', library.pickFolder, FolderOpen, '-mr-1']
            ] as const
          ).map(([label, onClick, Icon, extra]) => (
            <button
              key={label}
              type="button"
              aria-label={start ? undefined : label}
              title={start ? undefined : label}
              onClick={onClick}
              className={start ? textButton : cn(iconButton, extra)}
            >
              {start ? label : <Icon className="size-3.5" strokeWidth={1.5} />}
            </button>
          ))}
        </span>
      </div>

      {!error && count > 0 && (
        <div className="mt-1 flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 text-[12px] tabular-nums text-[var(--text-secondary)]">
          <span role="status">{paged && (last === offset + 1
            ? `${last.toLocaleString()} of ` : `${(offset + 1).toLocaleString()}–${last.toLocaleString()} of `)}
            {count.toLocaleString()} {count === 1 ? 'recording' : 'recordings'}</span>
          {paged && <div className="flex items-center gap-1">
            <button type="button" className={textButton + ' disabled:opacity-40'} disabled={loading || !offset}
              onClick={() => library.goToPage(page - 1)}>Newer</button>
            <button type="button" className={textButton + ' disabled:opacity-40'} disabled={loading || !moreClips}
              onClick={() => library.goToPage(page + 1)}>Older</button>
          </div>}
        </div>
      )}
      {message && <Notice className={cn('mt-1', !start && 'px-2')}>{message}</Notice>}
      {!start && exportsLine && (
        <button
          type="button"
          onClick={library.toggleExports}
          className="pressable -ml-1 mt-1 h-6 shrink-0 self-start rounded px-1 text-[12px] text-[var(--accent)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
        >
          {exportsLine}
        </button>
      )}

      {folderList}

      <div key={JSON.stringify([listing.folder, subpath, page])} className="-mx-1 mt-2 min-h-0 flex-1 overflow-y-auto overflow-x-hidden [scrollbar-width:thin]">
        {clips.length === 0 ? (
          !error && (
            <p className="text-pretty px-1 text-[12px] text-[var(--text-muted)]">
              {loading ? 'Reading folder…' : 'No recordings in this folder'}
            </p>
          )
        ) : (
          <ul
            className={cn(
              'grid',
              start ? 'grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-x-2 gap-y-3' : 'grid-cols-1 gap-1'
            )}
          >
            {clips.map(tile)}
          </ul>
        )}
      </div>
    </div>
  )
}
