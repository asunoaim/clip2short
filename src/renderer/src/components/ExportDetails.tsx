import { Popover } from '@base-ui/react/popover'
import { ChevronDown } from 'lucide-react'
import { useEffect, useState } from 'react'

type Plan = Awaited<ReturnType<typeof window.clip2short.planOutputs>>

export function useOutputPlan(source: string, dir: string | undefined, names: (string | undefined)[]) {
  const key = JSON.stringify([source, dir, names])
  const [result, setResult] = useState<{ key: string; plan: Plan | null }>()
  useEffect(() => {
    let current = true
    void window.clip2short.planOutputs(source, dir, names).then(
      plan => { if (current) setResult({ key, plan }) },
      () => { if (current) setResult({ key, plan: null }) }
    )
    return () => { current = false }
    // The list is rebuilt on render. Only request a new plan when its contents change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return result?.key === key ? result.plan : undefined
}

export interface ExportDetailsProps {
  source: string
  dir?: string
  name?: string
  length: string
  captions: string
  onPickFolder: () => void
  onClearFolder: () => void
}

function Details({ source, dir, name, length, captions, onPickFolder, onClearFolder }: ExportDetailsProps) {
  const plan = useOutputPlan(source, dir, [name])
  return (
    <Popover.Popup className="w-80 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-raised)] p-3 text-[12px] text-[var(--text-secondary)] shadow-lg">
      <Popover.Title className="text-[13px] font-medium text-[var(--text-primary)] [overflow-wrap:anywhere]">
        {plan === null ? 'Export folder unavailable' : plan?.files[0] ?? 'Checking filename…'}
      </Popover.Title>
      <p className="mt-1 tabular-nums">{length} · {captions}</p>
      <div className="mt-3 border-t border-[var(--border-hairline)] pt-2">
        <p>{dir ? 'Saved folder for all recordings' : 'Beside the recording'}</p>
        <p className="max-h-24 overflow-y-auto text-[var(--text-primary)] [overflow-wrap:anywhere]">{plan?.dir ?? dir}</p>
        <div className="mt-1 flex justify-between gap-1">
          <button type="button" className="h-7 text-[var(--accent)] hover:underline" onClick={onPickFolder}>Change folder</button>
          {dir && <button type="button" className="h-7 hover:underline" onClick={onClearFolder}>Use recording folder</button>}
        </div>
      </div>
    </Popover.Popup>
  )
}

export function ExportDetails(props: ExportDetailsProps) {
  return (
    <Popover.Root>
      <Popover.Trigger aria-label="Export details" title="Filename, folder, length and captions"
        className="titlebar-no-drag grid h-6 w-6 place-items-center rounded-r border-l border-black/20 bg-[var(--accent)] text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]">
        <ChevronDown size={14} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="end" sideOffset={6} className="z-50">
          <Details {...props} />
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
