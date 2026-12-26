import { Popover } from '@base-ui/react/popover'
import { ChevronDown } from 'lucide-react'
import { useEffect, useState } from 'react'

type Plan = Awaited<ReturnType<typeof window.clip2short.planOutput>>

function useOutputPlan(source: string, dir?: string, name?: string) {
  const key = JSON.stringify([source, dir, name])
  const [result, setResult] = useState<{ key: string; plan: Plan | null }>()
  useEffect(() => {
    let current = true
    void window.clip2short.planOutput(source, dir, name).then(
      plan => { if (current) setResult({ key, plan }) },
      () => { if (current) setResult({ key, plan: null }) }
    )
    return () => { current = false }
  }, [source, dir, name, key])
  return result?.key === key ? result.plan : undefined
}

export interface ExportDetailsProps {
  source: string
  dir?: string
  name?: string
  length: string
  fps: number
  bitrateMbps: number
  lowQuality: boolean
  captions: string
  onPickFolder: () => void
  onClearFolder: () => void
}

function Details({ source, dir, name, length, fps, bitrateMbps, lowQuality, captions, onPickFolder, onClearFolder }: ExportDetailsProps) {
  const plan = useOutputPlan(source, dir, name)
  return (
    <Popover.Popup className="w-80 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-raised)] p-3 text-[12px] text-[var(--text-secondary)] shadow-lg">
      <Popover.Title className="text-[13px] font-medium text-[var(--text-primary)] [overflow-wrap:anywhere]">
        {plan === null ? 'Export folder unavailable' : plan?.file ?? 'Checking filename…'}
      </Popover.Title>
      <p className="mt-1 tabular-nums">{length} · {fps} fps · {bitrateMbps} Mbps · {captions}</p>
      {lowQuality && <p className="mt-1 text-[var(--warning)]">Fast motion may look blocky.</p>}
      <div className="mt-3 border-t border-[var(--border-hairline)] pt-2">
        <p>{dir ? 'Saved folder for all recordings' : 'Beside the recording'}</p>
        <p className="max-h-24 overflow-y-auto text-[var(--text-primary)] [overflow-wrap:anywhere]">{plan?.dir ?? dir}</p>
        <div className="mt-1 flex justify-between gap-1">
          <button type="button" className="h-7 text-[var(--accent)] hover:underline" onClick={onPickFolder}>Change folder</button>
          {dir && <button type="button" className="h-7 text-[var(--accent)] hover:underline" onClick={onClearFolder}>Use recording folder</button>}
        </div>
      </div>
    </Popover.Popup>
  )
}

export function ExportDetails(props: ExportDetailsProps) {
  return (
    <Popover.Root>
      <Popover.Trigger aria-label="Export details" title="Filename, folder and export settings"
        className="titlebar-no-drag grid h-7 w-7 place-items-center rounded-l-[2.5px] rounded-r-lg bg-[var(--accent)] text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]">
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
