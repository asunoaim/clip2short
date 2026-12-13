import { Popover } from '@base-ui/react/popover'
import { RefreshCw } from 'lucide-react'
import { useRef, useState } from 'react'

type Result = Awaited<ReturnType<typeof window.clip2short.checkForUpdates>>

export function UpdateButton({ compact }: { compact: boolean }) {
  const pending = useRef(false)
  const [result, setResult] = useState<Result | 'checking' | 'failed'>('checking')
  const [openFailed, setOpenFailed] = useState(false)

  async function check() {
    if (pending.current) return
    pending.current = true
    setResult('checking')
    setOpenFailed(false)
    try {
      setResult(await window.clip2short.checkForUpdates())
    } catch {
      setResult('failed')
    } finally {
      pending.current = false
    }
  }

  const action = 'h-7 rounded border border-[var(--border-strong)] px-2 hover:bg-[var(--surface-hover)]'
  return (
    <Popover.Root onOpenChange={(open) => {
      if (open) void check()
    }}>
      <Popover.Trigger
        aria-label="Check for updates"
        title="Check for updates"
        className="titlebar-no-drag inline-flex h-7 items-center gap-1.5 rounded px-1.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
      >
        <RefreshCw aria-hidden="true" className="size-4" strokeWidth={1.5} />
        <span className={compact ? 'hidden xl:inline' : undefined}>Check for updates</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="end" sideOffset={8} className="z-50">
          <Popover.Popup className="flex w-64 flex-col items-start gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--surface-base)] p-3 text-[12px] text-[var(--text-primary)] tabular-nums">
            <Popover.Title className="text-[13px] font-medium">Clip2Short updates</Popover.Title>
            <Popover.Description role="status" className="text-[var(--text-secondary)]">
              {result === 'checking' ? 'Checking GitHub for updates…'
                : result === 'failed' ? 'Could not check for updates. Check your connection and try again.'
                : result.update ? `Version ${result.update} is available. You have ${result.current}.`
                : `Clip2Short ${result.current} is up to date.`}
            </Popover.Description>
            {result === 'failed' && <button className={action} onClick={check}>Try again</button>}
            {typeof result === 'object' && result.update && (
              <button className={action} onClick={() => {
                setOpenFailed(false)
                void window.clip2short.openRelease().catch(() => setOpenFailed(true))
              }}>View release on GitHub</button>
            )}
            {openFailed && <p role="alert">Could not open your browser. Try again.</p>}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
