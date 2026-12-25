import { useEffect, useRef, useState } from 'react'
import { Film, Trash2 } from 'lucide-react'
import { formatCompactDuration, formatShortDuration, middleTruncateFilename } from '@shared/timecode'
import type { RecentDraft } from '@shared/library'
import { useThumbOnScreen, type LibraryController } from '@renderer/lib/useLibrary'

export type LocateDraft = (path: string, key: string, onMismatch: () => void, earlierId?: string) => void

type DraftPictures = Pick<LibraryController, 'thumbs' | 'wantDraftThumb'>

function DraftPicture({ draftKey, pictures }: { draftKey: string; pictures: DraftPictures }) {
  const ref = useRef<HTMLSpanElement | null>(null)
  useThumbOnScreen(ref, draftKey, pictures.wantDraftThumb)
  const thumb = pictures.thumbs.get(draftKey)
  return (
    <span ref={ref} className="grid h-9 w-16 shrink-0 place-items-center overflow-hidden rounded bg-[var(--surface-raised)] text-[var(--text-muted)]">
      {thumb ? <img src={thumb.image} alt="" draggable={false} className="size-full object-cover" />
        : thumb === null && <Film aria-hidden="true" className="size-4" strokeWidth={1.5} />}
    </span>
  )
}

export function RecentDrafts({ pictures, disabled, onOpen, onLocate }: {
  pictures: DraftPictures
  onLocate: LocateDraft
  disabled: boolean
  onOpen: (path: string) => void
}) {
  const [drafts, setDrafts] = useState<RecentDraft[]>([])
  const [error, setError] = useState('')
  const [missing, setMissing] = useState<{ draft: RecentDraft; earlierId?: string }>()
  const [busy, setBusy] = useState(false)

  function loadDrafts() {
    void window.clip2short.recentDrafts().then(setDrafts).catch(() => setError('Could not load drafts.'))
  }
  useEffect(loadDrafts, [])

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

  if (!drafts.length && !error) return null
  return (
    <section aria-label="Recent drafts" className="my-3 w-full max-w-lg shrink-0 text-[12px]">
      <h2 className="mb-1 font-medium text-[var(--text-secondary)]">Recent drafts</h2>
      <ul className="max-h-48 overflow-y-auto [@media(height<800px)]:max-h-36">
        {drafts.map((draft) => (
          <li key={draft.key}>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={disabled || busy}
                title={draft.path}
                onClick={() => void select(draft, false)}
                className="flex h-12 min-w-0 flex-1 items-center gap-3 rounded px-1.5 hover:bg-[var(--surface-hover)] focus-visible:-outline-offset-2"
              >
                <DraftPicture draftKey={draft.key} pictures={pictures} />
                <span className="mr-auto truncate">{middleTruncateFilename(draft.name, 44)}{draft.activeName && ` · ${draft.activeName}`}</span>
                <span className="shrink-0 tabular-nums text-[var(--text-muted)]">
                  {new Date(draft.savedAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}
                </span>
              </button>
              <button
                type="button"
                disabled={busy || disabled}
                aria-label={`Remove draft for ${draft.name}`}
                title="Remove draft"
                onClick={() => void select(draft, true)}
                className="grid size-8 shrink-0 place-items-center rounded text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] focus-visible:-outline-offset-2"
              >
                <Trash2 className="size-4" strokeWidth={1.5} />
              </button>
            </div>
            {draft.earlierShorts && (
              <details className="px-2">
                <summary className="w-fit cursor-pointer leading-6 text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                  Earlier Shorts
                </summary>
                {draft.earlierShorts.map(short => (
                  <button
                    key={short.id}
                    type="button"
                    disabled={disabled || busy}
                    onClick={() => void select(draft, false, short.id)}
                    className="flex h-7 w-full items-center justify-between gap-3 rounded pr-2 pl-4 hover:bg-[var(--surface-hover)] focus-visible:-outline-offset-2"
                  >
                    <span className="truncate">Open {short.name}</span>
                    <span className="shrink-0 tabular-nums text-[var(--text-secondary)]">
                      Start {formatCompactDuration(short.startSec)} · Length {formatShortDuration(short.lengthSec)}
                    </span>
                  </button>
                ))}
              </details>
            )}
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="mt-1 text-[var(--warning)] [overflow-wrap:anywhere]">{error}</p>}
      {missing && !disabled && <button type="button" className="mt-1 h-7 rounded border border-[var(--border-strong)] px-2 hover:bg-[var(--surface-hover)]"
        disabled={busy} onClick={() => locate(missing)}>Locate recording</button>}
    </section>
  )
}
