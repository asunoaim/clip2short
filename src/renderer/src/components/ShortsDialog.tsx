import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { Copy, Plus, Trash2 } from 'lucide-react'
import { captionExportIssue, type NamedShort, type ShortEdit } from '@shared/session'
import type { ClipMetadata } from '@shared/types'
import { exportProblem } from '../lib/mediaErrors'
import { outputDuration } from '@shared/pauses'
import { layoutNames } from '../lib/layoutLabels'
import { useOutputPlan } from './ExportDetails'
import { formatCompactDuration, formatTimecode } from '@shared/timecode'
import { batchProgress, captionSummary, exportName, exportRequest, ShortQueue, type RowStatus } from '../short-queue'

const button = 'inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded px-2 hover:bg-[var(--surface-hover)] disabled:opacity-40'

interface Props {
  clip: ClipMetadata
  outputDir?: string
  onPickFolder: () => void
  onClearFolder: () => void
  rows: NamedShort[]
  active: number
  canTranscribe: boolean
  unchecked: Set<string>
  setUnchecked: Dispatch<SetStateAction<Set<string>>>
  onReviewCaptions: () => void
  fresh: () => ShortEdit
  onChange: (rows: NamedShort[], index: number, edited: boolean, isFresh?: boolean) => void
  onClose: () => void
  onBusy: (busy: boolean) => void
  onComplete: () => Promise<void>
}

export function ShortsDialog({
  clip, outputDir, onPickFolder, onClearFolder, rows, active, fresh, onChange, onClose, onBusy, onComplete,
  canTranscribe, onReviewCaptions, unchecked, setUnchecked
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const confirm = useRef<HTMLDialogElement>(null)
  const review = useRef<HTMLDialogElement>(null)
  const [pending, setPending] = useState<NamedShort[]>([])
  const [removing, setRemoving] = useState<number>()
  const [status, setStatus] = useState<Record<string, RowStatus>>({})
  const [batch, setBatch] = useState<NamedShort[]>([])
  const busy = batch.length > 0
  const progress = batchProgress(batch, status)
  const [queue] = useState(() => new ShortQueue(window.clip2short, (id, value) => {
    setStatus(prev => ({ ...prev, [id]: value }))
    if (value.state === 'Saved') setUnchecked(prev => new Set(prev).add(id))
  }))
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    const off = window.clip2short.onProgress(p => queue.progress(p.jobId, p.percent))
    return () => { off(); node.close() }
  }, [queue])

  const selected = rows.filter(row => !unchecked.has(row.id))
  const plan = useOutputPlan(clip.filePath, outputDir, (busy ? batch : selected).map(row => exportName(row.name, rows.length > 1)))
  const needsReview = (row: NamedShort) => Boolean(captionExportIssue(row.edit, canTranscribe))
  const affected = pending.filter(needsReview)
  async function run(items: NamedShort[], accepted = false) {
    if (busy || !items.length) return
    if (!accepted && items.some(needsReview)) {
      setPending(items)
      review.current?.showModal()
      return
    }
    setBatch(items)
    onBusy(true)
    try {
      const requests = new Map(items.map(row => [row.id, exportRequest(clip, row, rows.length > 1, outputDir)]))
      const complete = await queue.run(requests)
      // A retry can finish the last outstanding Short in this dialog.
      if (complete && rows.every(({ id }) => requests.has(id) || status[id]?.state === 'Saved')) {
        await onComplete()
      }
    } finally {
      setBatch([])
      onBusy(false)
    }
  }

  function edit(next: NamedShort[], index: number, isFresh = false) {
    if (next !== rows || index !== active) onChange(next, index, next !== rows, isFresh)
    onClose()
  }

  function add(source?: NamedShort) {
    const base = source ? source.name.slice(0, 52) + ' copy' : 'Short ' + (rows.length + 1)
    let name = base
    let n = 2
    while (rows.some(row => row.name === name)) name = base + ' ' + n++
    edit([...rows, { id: crypto.randomUUID(), name, edit: source ? structuredClone(source.edit) : fresh() }], rows.length, !source)
  }

  return (
    <dialog ref={dialog} aria-labelledby="shorts-title"
      onCancel={e => { e.preventDefault(); if (!busy) onClose() }}
      className="m-auto w-[720px] max-w-[94vw] max-h-[92dvh] open:flex open:flex-col rounded-lg border border-[var(--border-strong)] bg-[var(--surface-raised)] text-[13px] text-[var(--text-primary)] shadow-xl backdrop:bg-black/50">
      <div className="flex shrink-0 items-center justify-between gap-3 px-5 py-3">
        <div className="min-w-0">
          <h2 id="shorts-title" className="text-[15px] font-semibold">Manage Shorts</h2>
          <p className="mt-1 text-pretty text-[12px] text-[var(--text-secondary)]">
            Add Short starts a fresh selection. Duplicate copies the trim, layout, audio and captions.
          </p>
        </div>
        <button type="button" className={button} disabled={busy} onClick={() => add()}><Plus size={15} />Add Short</button>
      </div>
      <ul className="min-h-0 max-h-[60dvh] overflow-y-auto border-y border-[var(--border-hairline)]">
        {rows.map((row, i) => {
          const { id, name, edit: snapshot } = row
          const { trim, layout } = snapshot
          const result = status[id]
          const warning = needsReview(row)
          const filename = !busy ? plan?.files[selected.indexOf(row)] : undefined
          return (
            <li key={id} className="border-b border-[var(--border-hairline)] px-4 py-3 last:border-0">
              <div className="flex items-center gap-1">
                <label className="grid size-8 shrink-0 place-items-center">
                  <input type="checkbox" aria-label={'Export ' + name} disabled={busy} checked={!unchecked.has(id)}
                    className="size-4 accent-[var(--accent)]"
                    onChange={() => {
                      const next = new Set(unchecked)
                      if (!next.delete(id)) next.add(id)
                      setUnchecked(next)
                    }} />
                </label>
                <div className="min-w-0 flex-1">
                  <input aria-label={'Short name ' + (i + 1)} defaultValue={name} maxLength={60} disabled={busy}
                    placeholder="Short name (up to 60 characters)"
                    title={name} className="h-7 w-full rounded border border-[var(--border-strong)] bg-[var(--surface-base)] px-2 font-medium"
                    onKeyDown={e => {
                      if (e.key === 'Escape') {
                        e.preventDefault()
                        e.currentTarget.value = name
                        e.currentTarget.blur()
                      } else if (e.key === 'Enter') e.currentTarget.blur()
                    }}
                    onBlur={e => {
                      const value = e.currentTarget.value.trim() || name
                      e.currentTarget.value = value
                      if (value !== name) {
                        setStatus(prev => {
                          const next = { ...prev }
                          delete next[id]
                          return next
                        })
                        onChange(rows.map(r => r.id === id ? { ...r, name: value } : r), active, true)
                      }
                    }} />
                  <div className="mt-1 flex flex-wrap gap-x-2 text-[12px] tabular-nums text-[var(--text-secondary)]">
                    {i === active && <span className="text-[var(--accent)]">Editing</span>}
                    {formatTimecode(trim.startSec)} to {formatTimecode(trim.endSec)}
                    <span>{layoutNames[layout.mode]}</span>
                    <span>{formatCompactDuration(outputDuration(trim))} long</span>
                    <span className={warning ? 'text-[var(--warning)]' : undefined}>{captionSummary(snapshot, canTranscribe)}</span>
                  </div>
                  {filename && <div title={filename} className="truncate text-[12px] text-[var(--text-muted)]">{filename}</div>}
                </div>
                <button type="button" className={button + ' ml-2'} disabled={busy} aria-label={'Edit ' + name} onClick={() => edit(rows, i)}>Edit</button>
                <button type="button" className={button} disabled={busy} onClick={() => add(row)} aria-label={'Duplicate ' + name}><Copy size={15} strokeWidth={1.5} />Duplicate</button>
                <button type="button" className={button} disabled={busy || rows.length === 1} aria-label={'Remove ' + name}
                  title={rows.length === 1 ? 'Keep at least one Short' : 'Remove'}
                  onClick={() => { setRemoving(i); confirm.current?.showModal() }}><Trash2 size={15} /></button>
              </div>
              {result && <div className="ml-9 mt-1 flex items-center gap-3 text-[12px] tabular-nums" role="status">
                {result.state === 'Encoding' ? <>
                  <progress aria-label={name} max={100} value={result.percent} className="h-2 w-32 appearance-none [&::-webkit-progress-bar]:bg-[var(--border-strong)] [&::-webkit-progress-value]:bg-[var(--accent)]" />
                  {Math.round(result.percent)}%
                </> : result.state}
                {result.state === 'Saved' && <button type="button" title={result.path} className="h-7 min-w-0 truncate text-[var(--accent)] hover:underline"
                  onClick={() => window.clip2short.showInFolder(result.path)}>Show in folder ({result.path.split(/[\\/]/).pop()})</button>}
                {result.state === 'Failed' && <span className="min-w-0 [overflow-wrap:anywhere] text-[var(--warning)]">{exportProblem(result.message)}</span>}
                {(result.state === 'Waiting' || result.state === 'Encoding') &&
                  <button type="button" className={button} aria-label={'Cancel ' + name} onClick={() => queue.cancel(id)}>Cancel</button>}
                {(result.state === 'Cancelled' || result.state === 'Failed') &&
                  <button type="button" className={button} disabled={busy} aria-label={'Retry ' + name} onClick={() => run([row])}>Retry</button>}
              </div>}
            </li>
          )
        })}
      </ul>
      <div className="flex shrink-0 flex-col gap-2 px-5 py-3 text-[12px] text-[var(--text-secondary)]">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[var(--text-primary)]">{outputDir ? 'Saved folder for all recordings' : 'Beside the recording'}</p>
            <p className="max-h-12 overflow-y-auto [overflow-wrap:anywhere]">
              {plan === null ? 'Export folder unavailable' : plan?.dir ?? 'Checking folder…'}
            </p>
          </div>
          <div className="flex shrink-0 gap-1">
            <button type="button" className={button} disabled={busy} onClick={onPickFolder}>Change folder</button>
            {outputDir && (
              <button type="button" className={button} disabled={busy} onClick={onClearFolder}>Use recording folder</button>
            )}
          </div>
        </div>
        {busy ? (
          <div role="status" className="border-t border-[var(--border-hairline)] pt-2">
            <div className="flex items-center justify-between gap-3 font-medium text-[var(--text-primary)]">
              <span className="min-w-0 truncate" title={progress.active?.name}>
                {progress.active ? (progress.cancelling ? 'Cancelling ' : 'Saving ') + progress.active.name : 'Finishing export…'}
              </span>
              <span className="shrink-0 tabular-nums">{progress.saved} of {batch.length} saved, {progress.waiting} waiting</span>
            </div>
            <p className="mt-1">This list stays open until exports finish. Cancel a Short now or retry it afterward.</p>
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <span className="mr-auto min-w-0 truncate" title={rows[active].name}>
              Ctrl+E in the editor exports only <strong className="font-medium text-[var(--text-primary)]">{rows[active].name}</strong>
            </span>
            <button type="button" className={button} onClick={onClose}>Done</button>
            <button type="button" className="h-8 shrink-0 rounded bg-[var(--accent)] px-3 font-medium text-[var(--accent-foreground)] disabled:opacity-50"
              disabled={!selected.length} onClick={() => run(selected)}>
              Export selected ({selected.length})
            </button>
          </div>
        )}
      </div>
      <dialog ref={review} role="alertdialog" aria-labelledby="review-title" aria-describedby="review-detail"
        onClose={() => setPending([])}
        className="m-auto w-96 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-raised)] p-4 text-[var(--text-primary)] backdrop:bg-black/50">
        <h3 id="review-title" className="text-[15px] font-semibold">Check captions before exporting</h3>
        <p id="review-detail" className="mt-2 text-pretty leading-5 text-[var(--text-secondary)]">
          Review each Short to generate captions, or export with only the captions already available.
        </p>
        <ul className="my-3 max-h-40 overflow-auto">
          {affected.map(row => (
            <li key={row.id} className="flex items-center justify-between gap-3 py-1">
              <span className="truncate" title={row.name}>{row.name}</span>
              <span className="shrink-0 text-[var(--warning)]">
                {captionExportIssue(row.edit, canTranscribe) === 'missing' ? 'No captions' : 'Partial captions'}
              </span>
            </li>
          ))}
        </ul>
        <div className="flex justify-end gap-1">
          <button type="button" className={button} onClick={() => review.current?.close()}>Cancel</button>
          <button type="button" className={button} onClick={() => {
            review.current?.close()
            void run(pending, true)
          }}>Export anyway</button>
          <button type="button" className={button + ' border border-[var(--border-strong)]'}
            onClick={() => {
              const index = rows.findIndex(row => row.id === affected[0]?.id)
              if (index < 0) return
              onReviewCaptions()
              edit(rows, index)
            }}>Review captions</button>
        </div>
      </dialog>
      <dialog ref={confirm} role="alertdialog" aria-labelledby="remove-title" aria-describedby="remove-detail"
        className="m-auto w-80 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-raised)] p-5 text-[var(--text-primary)] backdrop:bg-black/50">
        <h3 id="remove-title" className="break-words font-semibold">Remove "{rows[removing ?? 0]?.name}"?</h3>
        <p id="remove-detail" className="my-3 text-[var(--text-secondary)]">This deletes its edits. The recording and exported files stay on disk.</p>
        <div className="flex justify-end gap-2">
          <button type="button" className={button} onClick={() => confirm.current?.close()}>Cancel</button>
          <button type="button" className={button + ' text-[var(--warning)]'} onClick={() => {
            if (removing === undefined) return
            const next = rows.filter((_, i) => i !== removing)
            onChange(next, removing < active ? active - 1 : Math.min(active, next.length - 1), true)
            confirm.current?.close()
          }}>Remove</button>
        </div>
      </dialog>
    </dialog>
  )
}
