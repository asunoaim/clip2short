import { useEffect, useRef, useState } from 'react'
import { Film, Trash2 } from 'lucide-react'
import { formatCompactDuration, formatShortDuration } from '@shared/timecode'
import type { RecentDraft } from '@shared/library'
import { cn } from '@renderer/lib/cn'
import { useThumbOnScreen, type LibraryController } from '@renderer/lib/useLibrary'
import { HOME_TILES, homeRow, TileName } from './LibraryPanel'

export type LocateDraft = (path: string, key: string, onMismatch: () => void, earlierId?: string) => void

type DraftPictures = Pick<LibraryController, 'thumbs' | 'wantDraftThumb'>

function DraftPicture({ draftKey, pictures }: { draftKey: string; pictures: DraftPictures }) {
  const ref = useRef<HTMLSpanElement | null>(null)
  useThumbOnScreen(ref, draftKey, pictures.wantDraftThumb)
  const thumb = pictures.thumbs.get(draftKey)
  return (
    <span ref={ref} className="bracket-tile relative grid aspect-video w-full shrink-0 place-items-center rounded-md bg-[var(--surface-raised)] text-[var(--text-muted)]">
      {thumb ? <img src={thumb.image} alt="" draggable={false} className="absolute inset-0 size-full rounded-md object-cover" />
        : <Film aria-hidden="true" className="size-4" strokeWidth={1.5} />}
    </span>
  )
}

export function RecentDrafts({ all = false, onCount, pictures, disabled, onOpen, onLocate }: {
  all?: boolean
  onCount?: (count: number) => void
  pictures: DraftPictures
  onLocate: LocateDraft
  disabled: boolean
  onOpen: (path: string) => void
}) {
  const [drafts, setDrafts] = useState<RecentDraft[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [missing, setMissing] = useState<{ draft: RecentDraft; earlierId?: string }>()
  const [busy, setBusy] = useState(false)

  function loadDrafts() {
    void window.clip2short.recentDrafts().then(setDrafts).catch(() => setError('Could not load drafts.')).finally(() => setLoaded(true))
  }
  useEffect(loadDrafts, [])
  useEffect(() => onCount?.(drafts.length), [drafts.length, onCount])

  async function locate({ draft, earlierId }: { draft: RecentDraft; earlierId?: string }) {
    setBusy(true)
    try {
      const picked = await window.clip2short.openFileDialog()
      if (picked) {
        setError('')
        onLocate(picked, draft.key, () => {
          setError('Could not match this file to ' + draft.name + '. Choose the original recording. Your draft is unchanged.')
        }, earlierId)
      }
    } catch {
      setError('Could not open the file picker. Try again.')
    } finally {
      setBusy(false)
    }
  }

  async function select(draft: RecentDraft, remove: boolean, earlierId?: string) {
    setMissing(undefined)
    setBusy(true)
    setError('')
    try {
      if (remove) {
        if (await window.clip2short.removeDraft(draft.key)) {
          setDrafts((items) => items.filter((item) => item.key !== draft.key))
        }
      } else {
        const path = await window.clip2short.draftSource(draft.key)
        if (!path) {
          setMissing({ draft, earlierId })
          setError(draft.name + ' is missing or changed. Locate the original recording to reopen this draft.')
        } else if (earlierId !== undefined) {
          onLocate(path, draft.key, () => {
            setError('Could not open that Short. Choose an edit from the updated list.')
            loadDrafts()
          }, earlierId)
        } else {
          onOpen(path)
        }
      }
    } catch {
      setError(remove ? 'Could not remove the draft.' : 'Could not open the draft.')
    } finally {
      setBusy(false)
    }
  }

  const status = (
    <>
      {error && <p role="alert" className="mt-1 text-[var(--warning)] [overflow-wrap:anywhere]">{error}</p>}
      {missing && !disabled && <button type="button" className="mt-1 h-7 rounded border border-[var(--border-strong)] px-2 hover:bg-[var(--surface-hover)]"
        disabled={busy} onClick={() => locate(missing)}>Locate recording</button>}
    </>
  )
  const savedAt = (draft: RecentDraft) =>
    new Date(draft.savedAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
  const removeButton = (draft: RecentDraft, className: string) => (
    <button
      type="button"
      disabled={busy || disabled}
      aria-label={`Remove draft for ${draft.name}`}
      title="Remove draft"
      onClick={() => void select(draft, true)}
      className={cn('grid shrink-0 place-items-center rounded text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] focus-visible:-outline-offset-2', className)}
    >
      <Trash2 className="size-4" strokeWidth={1.5} />
    </button>
  )
  const earlier = (draft: RecentDraft) => draft.earlierShorts && (
    <details className="px-1">
      <summary className="w-fit cursor-pointer leading-6 text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
        Earlier Shorts
      </summary>
      {draft.earlierShorts.map(short => (
        <button
          key={short.id}
          type="button"
          disabled={disabled || busy}
          onClick={() => void select(draft, false, short.id)}
          className="flex w-full flex-col items-start rounded px-2 py-1 text-left hover:bg-[var(--surface-hover)] focus-visible:-outline-offset-2"
        >
          <span className="max-w-full truncate">Open {short.name}</span>
          <span className="shrink-0 tabular-nums text-[var(--text-secondary)]">
            Start {formatCompactDuration(short.startSec)} · Length {formatShortDuration(short.lengthSec)}
          </span>
        </button>
      ))}
    </details>
  )

  return (
    <div className="text-[12px]">
      {loaded && !drafts.length && !error && (
        <p className="text-pretty text-[var(--text-muted)]">No drafts yet. Clip2Short saves your edits here.</p>
      )}
      {(error || missing) && <div className="mb-3">{status}</div>}
      <ul className={homeRow}>
        {(all ? drafts : drafts.slice(0, HOME_TILES)).map((draft) => (
          <li key={draft.key} className="group/draft relative min-w-0">
            <button
              type="button"
              disabled={disabled || busy}
              title={draft.path}
              onClick={() => void select(draft, false)}
              className="group flex w-full min-w-0 flex-col rounded-md border border-transparent p-1 text-left focus-visible:-outline-offset-2 disabled:opacity-45"
            >
              <DraftPicture draftKey={draft.key} pictures={pictures} />
              <TileName name={draft.name} />
              <span className="sr-only text-[12px] [overflow-wrap:anywhere] group-focus-visible:not-sr-only group-focus-visible:mt-1">{draft.name}</span>
              <span className="w-full truncate pr-7 tabular-nums text-[var(--text-muted)]">
                {savedAt(draft)}{draft.activeName && ` · ${draft.activeName}`}
              </span>
            </button>
            {/* The zero-height anchor keeps the button on the date line when Earlier Shorts opens */}
            <div className="relative h-0">
              {removeButton(draft, 'absolute bottom-0 right-0 size-7 opacity-0 focus-visible:opacity-100 group-hover/draft:opacity-100')}
            </div>
            {earlier(draft)}
          </li>
        ))}
      </ul>
    </div>
  )
}
