import { memo, useRef, useState } from 'react'
import { Tooltip } from '@base-ui/react/tooltip'
import { Bookmark, Plus, Trash2 } from 'lucide-react'
import type { LayoutMode, SavedPreset } from '@shared/types'
import { fillDescription, layoutNames } from '../lib/layoutLabels'
import { navigateOptions } from '../lib/editorKeys'
import { useInlineHelp } from './useInlineHelp'
import { cn } from '@renderer/lib/cn'

interface LayoutRailProps {
  activeMode: LayoutMode
  sourceAspect: number
  wideCam: boolean
  presets: SavedPreset[]
  onSelectMode: (mode: LayoutMode) => void
  onSavePreset: (name: string) => Promise<void>
  onApplyPreset: (preset: SavedPreset) => void
  onDeletePreset: (id: string) => Promise<void>
  onRestorePreset: (preset: SavedPreset) => Promise<void>
  libraryPanel: React.ReactNode
}

function revealForm(form: HTMLFormElement | null) {
  form?.scrollIntoView({ block: 'nearest' })
}

const MODES: LayoutMode[] = ['split', 'pip', 'wide-blur', 'blur', 'full']

function ModeGlyph({ mode, active, wideCam }: { mode: LayoutMode; active: boolean; wideCam: boolean }) {
  const accent = active ? 'bg-[var(--accent)]/60' : 'bg-[var(--accent)]/40'
  const cam = active ? 'bg-[var(--facecam)]/75' : 'bg-[var(--facecam)]/60'
  return (
    <div className="layout-diagram relative flex h-11 w-6 shrink-0 flex-col overflow-hidden rounded-[3px] border border-[var(--border-strong)] bg-[var(--surface-backdrop)] p-0.5">
      {mode === 'split' && (
        <>
          <div className={cn('h-[34%] w-full rounded-[1px]', cam)} />
          <div className={cn('mt-0.5 w-full flex-1 rounded-[1px]', accent)} />
        </>
      )}
      {mode === 'pip' && (
        <div className={cn('relative h-full w-full rounded-[1px]', accent)}>
          <div className={cn('absolute right-0.5 top-1 h-1/4 w-3/5 rounded-[1px]', cam)} />
        </div>
      )}
      {mode === 'wide-blur' && (
        <div className="relative flex h-full w-full items-center justify-center rounded-[1px] bg-[var(--surface-raised)]">
          <div className={cn('mt-0.5 h-[76%] w-full rounded-[1px]', accent)} />
          {wideCam && <div className={cn('absolute top-0.5 h-2.5 w-3.5 rounded-[1px]', cam)} />}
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
  activeMode, sourceAspect, wideCam,
  presets,
  onSelectMode,
  onSavePreset,
  onApplyPreset,
  onDeletePreset,
  onRestorePreset,
  libraryPanel
}: LayoutRailProps) {
  const [tab, setTab] = useState<'layout' | 'library'>('layout')
  const [removed, setRemoved] = useState<SavedPreset | null>(null)
  const [adding, setAdding] = useState(false)
  const [presetName, setPresetName] = useState('')
  const [presetError, setPresetError] = useState<string | null>(null)
  const savingPreset = useRef(false)

  const presetHelp = useInlineHelp('Save preset',
    'Reuse this layout, crops, cutouts and caption style on other clips.')

  const descriptions = {
    split: 'Cam on top', pip: 'Over game', 'wide-blur': wideCam ? 'Cam on' : 'Cam off',
    blur: 'Whole video', full: fillDescription(sourceAspect)
  }

  /** Runs one preset change at a time and says what to do when it fails. */
  const changePreset = async (action: () => Promise<void>, verb: string): Promise<boolean> => {
    if (savingPreset.current) return false
    savingPreset.current = true
    setPresetError(null)
    try {
      await action()
      return true
    } catch {
      setPresetError(`Could not ${verb} the preset. Check that your system drive has space, then try again.`)
      return false
    } finally {
      savingPreset.current = false
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const clean = presetName.trim()
    if (!clean || !(await changePreset(() => onSavePreset(clean), 'save'))) return
    setRemoved(null)
    setPresetName('')
    setAdding(false)
  }

  return (
    <aside data-panel={tab} className="editor-rail flex w-40 shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--surface-base)] p-3">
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
                ? 'bg-[var(--accent)]/20 text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
          >
            {id === 'layout' ? 'Layout' : 'Library'}
          </button>
        ))}
      </div>

      {tab === 'library' && <div className="mt-2 flex min-h-0 flex-1 flex-col">{libraryPanel}</div>}
      {tab === 'layout' && (
        <div className="-mx-2 min-h-0 flex-1 overflow-y-auto px-2 pb-2 [scrollbar-width:thin]">
          <div className="layout-options mt-2 flex flex-col gap-1.5" role="radiogroup" data-arrow-keys aria-label="Vertical layout mode" onKeyDown={navigateOptions}>
            {MODES.map((mode) => {
              const active = activeMode === mode
              return (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  tabIndex={active ? 0 : -1}
                  aria-checked={active}
                  onClick={() => onSelectMode(mode)}
                  className={cn(
                    'pressable flex items-center gap-1.5 rounded-md border font-medium px-1.5 py-1.5 text-left',
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent)]/15 font-semibold text-[var(--text-primary)]'
                      : 'border-transparent bg-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)]'
                  )}
                >
                  <ModeGlyph mode={mode} active={active} wideCam={wideCam} />
                  <div className="min-w-0">
                    <div className="truncate text-[13px]">{layoutNames[mode]}</div>
                    <div className="truncate text-[12px] font-normal text-[var(--text-muted)]">{descriptions[mode]}</div>
                  </div>
                </button>
              )
            })}
          </div>

          <div className="mt-4 flex items-center gap-1 border-t border-[var(--border-hairline)] pt-3">
            <button
              type="button"
              aria-expanded={adding}
              onClick={() => {
                setPresetError(null)
                setAdding((v) => !v)
              }}
              className="pressable inline-flex h-6 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded border border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <Plus className="size-3.5" strokeWidth={1.5} />Save preset
            </button>
            {presetHelp.button}
          </div>
          {presetHelp.description}

          {adding && (
            <form onSubmit={handleSubmit} ref={revealForm} className="mt-2 flex flex-col gap-1.5">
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

          {presetError && (
            <p role="alert" className="mt-2 text-pretty text-[12px] text-[var(--danger)]">{presetError}</p>
          )}

          {removed && (
            <button type="button" autoFocus className="mt-2 w-full rounded py-1 text-[12px] text-[var(--accent)] hover:bg-[var(--surface-hover)]"
              title={'Restore ' + removed.name}
              onClick={async () => {
                if (await changePreset(() => onRestorePreset(removed), 'restore')) setRemoved(null)
              }}>Undo delete</button>
          )}
          <div className="mt-2 flex flex-col gap-1">
            {presets.map((p) => (
              <div
                key={p.id}
                className="group flex min-h-7 items-center justify-between rounded px-1.5 hover:bg-[var(--surface-raised)]"
              >
                <Tooltip.Root>
                  <Tooltip.Trigger
                    type="button"
                    onClick={() => onApplyPreset(p)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[12px] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]"
                  >
                    <Bookmark className="size-3 shrink-0 text-[var(--text-muted)]" strokeWidth={1.5} />
                    <span className="line-clamp-2 min-w-0 py-0.5 [overflow-wrap:anywhere]">{p.name}</span>
                  </Tooltip.Trigger>
                  <Tooltip.Portal>
                    <Tooltip.Positioner side="right" sideOffset={28} className="z-50">
                      <Tooltip.Popup className="max-w-64 rounded border border-[var(--border-strong)] bg-[var(--surface-raised)] px-2 py-1 text-[12px] text-[var(--text-primary)] [overflow-wrap:anywhere]">
                        {p.name}
                      </Tooltip.Popup>
                    </Tooltip.Positioner>
                  </Tooltip.Portal>
                </Tooltip.Root>
                <button
                  type="button"
                  aria-label={`Delete preset ${p.name}`}
                  title="Delete preset"
                  onClick={async () => {
                    if (await changePreset(() => onDeletePreset(p.id), 'delete')) setRemoved(p)
                  }}
                  className="hidden size-6 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--danger)] focus-visible:inline-flex group-hover:inline-flex group-focus-within:inline-flex"
                >
                  <Trash2 className="size-3" strokeWidth={1.5} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  )
})
