import { memo, useState } from 'react'
import { Bookmark, Plus, Trash2 } from 'lucide-react'
import type { LayoutMode, SavedPreset } from '@shared/types'
import { navigateOptions } from '../lib/editorKeys'
import { cn } from '@renderer/lib/cn'

interface LayoutRailProps {
  activeMode: LayoutMode
  presets: SavedPreset[]
  onSelectMode: (mode: LayoutMode) => void
  onSavePreset: (name: string) => void
  onApplyPreset: (preset: SavedPreset) => void
  onDeletePreset: (id: string) => void
  libraryPanel: React.ReactNode
}

const MODES: { id: LayoutMode; label: string; desc: string }[] = [
  { id: 'split', label: 'Split', desc: 'Cam + Game' },
  { id: 'pip', label: 'PiP', desc: 'Floating Cam' },
  { id: 'wide-blur', label: 'Wide Blur', desc: 'Blur + Cam' },
  { id: 'blur', label: 'Blur BG', desc: 'Full 16:9' },
  { id: 'full', label: 'Full', desc: 'Vertical Crop' }
]

function ModeGlyph({ mode, active }: { mode: LayoutMode; active: boolean }) {
  const accent = active ? 'bg-[var(--accent)]/60' : 'bg-[var(--text-muted)]/35'
  const cam = active ? 'bg-[var(--facecam)]/75' : 'bg-[var(--text-muted)]/55'
  return (
    <div className="relative flex h-11 w-6 shrink-0 flex-col overflow-hidden rounded-[3px] border border-[var(--border-strong)] bg-[var(--surface-backdrop)] p-0.5">
      {mode === 'split' && (
        <>
          <div className={cn('h-[34%] w-full rounded-[1px]', cam)} />
          <div className={cn('mt-0.5 w-full flex-1 rounded-[1px]', accent)} />
        </>
      )}
      {mode === 'pip' && (
        <div className={cn('relative h-full w-full rounded-[1px]', accent)}>
          <div className={cn('absolute right-0.5 top-1 h-2.5 w-3 rounded-[1px]', cam)} />
        </div>
      )}
      {mode === 'wide-blur' && (
        <div className="relative flex h-full w-full items-center justify-center rounded-[1px] bg-[var(--surface-raised)]">
          <div className={cn('mt-0.5 h-[76%] w-full rounded-[1px]', accent)} />
          <div className={cn('absolute top-0.5 h-2.5 w-3.5 rounded-[1px]', cam)} />
        </div>
      )}
      {mode === 'blur' && (
        <div className="flex h-full w-full items-center justify-center rounded-[1px] bg-[var(--surface-raised)]">
          <div className={cn('h-3.5 w-full', accent)} />
        </div>
      )}
      {mode === 'full' && <div className={cn('h-full w-full rounded-[1px]', accent)} />}
    </div>
  )
}

export const LayoutRail = memo(function LayoutRail({
  activeMode,
  presets,
  onSelectMode,
  onSavePreset,
  onApplyPreset,
  onDeletePreset,
  libraryPanel
}: LayoutRailProps) {
  const [tab, setTab] = useState<'layout' | 'library'>('layout')
  const [adding, setAdding] = useState(false)
  const [presetName, setPresetName] = useState('')

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = presetName.trim()
    if (!clean) return
    onSavePreset(clean)
    setPresetName('')
    setAdding(false)
  }

  return (
    <aside className="flex w-40 shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--surface-base)] p-3">
      <div
        role="tablist"
        aria-label="Left panel"
        onKeyDown={navigateOptions}
        className="mb-1 grid h-8 shrink-0 grid-cols-2 rounded-md border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] p-0.5"
      >
        {(['layout', 'library'] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            tabIndex={tab === id ? 0 : -1}
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              'flex items-center justify-center gap-1 rounded text-[12px] font-medium transition-colors',
              tab === id
                ? 'bg-[var(--surface-raised)] text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
          >
            {id === 'layout' ? 'Layout' : 'Library'}
          </button>
        ))}
      </div>

      {tab === 'library' && <div className="mt-2 flex min-h-0 flex-1 flex-col">{libraryPanel}</div>}
      {tab === 'layout' && (
        <>
          <div className="mt-2 flex flex-col gap-1.5" role="radiogroup" data-arrow-keys aria-label="Vertical layout mode" onKeyDown={navigateOptions}>
            {MODES.map((m) => {
              const active = activeMode === m.id
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  tabIndex={active ? 0 : -1}
                  aria-checked={active}
                  onClick={() => onSelectMode(m.id)}
                  className={cn(
                    'pressable flex items-center gap-2 rounded-md border px-2 py-1.5 text-left',
                    active
                      ? 'border-[var(--accent)] bg-[var(--surface-raised)] text-[var(--text-primary)]'
                      : 'border-transparent bg-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)]'
                  )}
                >
                  <ModeGlyph mode={m.id} active={active} />
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium">{m.label}</div>
                    <div className="truncate text-[12px] text-[var(--text-muted)]">{m.desc}</div>
                  </div>
                </button>
              )
            })}
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-[var(--border-hairline)] pt-3">
            <span className="text-[12px] font-medium text-[var(--text-secondary)]">Presets</span>
            <button
              type="button"
              aria-label="Save current layout as preset"
              onClick={() => setAdding((v) => !v)}
              className="pressable inline-flex size-6 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <Plus className="size-3.5" strokeWidth={1.5} />
            </button>
          </div>

          {adding && (
            <form onSubmit={handleSubmit} className="mt-2 flex flex-col gap-1.5">
              <input
                type="text"
                autoFocus
                maxLength={60}
                aria-label="Preset name"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    setAdding(false)
                  }
                }}
                placeholder="e.g. Valorant Cam"
                className="h-7 w-full rounded border border-[var(--border-strong)] bg-[var(--surface-backdrop)] px-2 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              <div className="flex gap-1">
                <button
                  type="submit"
                  className="pressable flex-1 rounded bg-[var(--surface-raised)] py-1 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setAdding(false)}
                  className="rounded px-2 py-1 text-[12px] text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <div className="mt-2 flex flex-1 flex-col gap-1 overflow-y-auto">
            {presets.length === 0 ? (
              <p className="text-pretty text-[12px] text-[var(--text-muted)]">
                Save your layout, framing sliders, and caption style to reuse on every clip.
              </p>
            ) : (
              presets.map((p) => (
                <div
                  key={p.id}
                  className="group flex h-7 items-center justify-between rounded px-1.5 hover:bg-[var(--surface-raised)]"
                >
                  <button
                    type="button"
                    title={p.name}
                    onClick={() => onApplyPreset(p)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[12px] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]"
                  >
                    <Bookmark className="size-3 shrink-0 text-[var(--text-muted)]" strokeWidth={1.5} />
                    <span className="min-w-0 truncate">{p.name}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete preset ${p.name}`}
                    onClick={() => onDeletePreset(p.id)}
                    className="hidden size-6 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--danger)] focus-visible:inline-flex group-hover:inline-flex group-focus-within:inline-flex"
                  >
                    <Trash2 className="size-3" strokeWidth={1.5} />
                  </button>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </aside>
  )
})
