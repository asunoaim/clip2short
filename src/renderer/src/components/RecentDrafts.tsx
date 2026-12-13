import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { middleTruncateFilename } from '@shared/timecode'
import type { RecentDraft } from '@shared/library'

export function RecentDrafts({ disabled, onOpen }: {
  disabled: boolean
  onOpen: (path: string) => void
}) {
  const [drafts, setDrafts] = useState<RecentDraft[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    window.clip2short.recentDrafts().then(setDrafts).catch(() => setError('Could not load drafts.'))
  }, [])

  async function select(draft: RecentDraft, remove: boolean) {
    setBusy(true)
    setError('')
    try {
      if (remove) {
        if (await window.clip2short.removeDraft(draft.key)) {
          setDrafts((items) => items.filter((item) => item.key !== draft.key))
        }
      } else {
        const path = await window.clip2short.draftSource(draft.key)
        if (path) onOpen(path)
        else setError('Recording missing or changed. If you moved it, open it in its new folder.')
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
      <ul className="max-h-32 overflow-y-auto">
        {drafts.map((draft) => (
          <li key={draft.key} className="flex items-center gap-1">
            <button
              type="button"
              disabled={disabled || busy}
              title={draft.path}
              onClick={() => void select(draft, false)}
              className="flex h-8 min-w-0 flex-1 items-center justify-between gap-3 rounded px-2 hover:bg-[var(--surface-hover)] focus-visible:-outline-offset-2"
            >
              <span className="truncate">{middleTruncateFilename(draft.name, 44)}</span>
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
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="mt-1 text-[var(--warning)]">{error}</p>}
    </section>
  )
}
