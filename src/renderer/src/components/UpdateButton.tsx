import { Popover } from '@base-ui/react/popover'
import { RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

type Result = Awaited<ReturnType<typeof window.clip2short.checkForUpdates>>

export function UpdateButton({ compact, blocked }: { compact: boolean; blocked: boolean }) {
  const pending = useRef(false)
  const manual = useRef(false)
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<Result | 'checking' | 'failed'>('checking')
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState('')

  async function check() {
    if (pending.current) return
    pending.current = true
    setResult('checking')
    setError('')
    try {
      const release = await window.clip2short.checkForUpdates()
      setResult(release)
      if (release.update && !manual.current) setOpen(true)
    } catch {
      setResult('failed')
    } finally {
      pending.current = false
    }
  }

  useEffect(() => {
    void check()
  }, [])

  async function install() {
    if (pending.current || blocked || typeof result !== 'object' || !result.update) return
    pending.current = true
    setProgress(0)
    setError('')
    const unsubscribe = window.clip2short.onUpdateProgress(setProgress)
    try {
      if (await window.clip2short.installUpdate(result.update) === 'restarting') return
      setError('The restart stopped to protect your work. Try again when ready.')
    } catch {
      setError('Could not download or verify the update. Check for updates again.')
    } finally {
      unsubscribe()
    }
    pending.current = false
    setProgress(null)
  }

  const available = typeof result === 'object' && result.update
  const label = progress !== null ? `Updating ${progress}%`
    : available ? 'Update available' : 'Check for updates'
  const action = 'h-7 rounded border border-[var(--border-strong)] px-2 hover:bg-[var(--surface-hover)]'
  return (
    <Popover.Root open={open} onOpenChange={(next) => {
      manual.current = true
      setOpen(next)
      if (next && !available) void check()
    }}>
      <Popover.Trigger
        aria-label={label}
        title={label}
        className="titlebar-no-drag inline-flex h-7 items-center gap-1.5 rounded px-1.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
      >
        <RefreshCw aria-hidden="true" className="size-4" strokeWidth={1.5} />
        <span className={compact ? 'hidden xl:inline' : 'tabular-nums'}>{label}</span>
        {compact && available && (
          <span className="tabular-nums xl:hidden">{progress !== null ? progress + '%' : 'Update'}</span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="end" sideOffset={8} className="z-50">
          <Popover.Popup initialFocus={manual.current} className="flex w-64 flex-col items-start gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--surface-base)] p-3 text-[12px] text-[var(--text-primary)] tabular-nums">
            <Popover.Title className="text-[13px] font-medium">Clip2Short updates</Popover.Title>
            <Popover.Description role="status" className="text-[var(--text-secondary)]">
              {progress === 100 ? 'Verifying the installer before restart…'
                : progress !== null ? `Downloading update… ${progress}%`
                : result === 'checking' ? 'Checking GitHub for updates…'
                : result === 'failed' ? 'Could not check for updates. Check your connection and try again.'
                : result.update ? `Version ${result.update} is available. You have ${result.current}.`
                : `Clip2Short ${result.current} is up to date.`}
            </Popover.Description>
            {result === 'failed' && <button className={action} onClick={check}>Try again</button>}
            {progress !== null && <progress className="w-full" aria-label="Update download" max={100} value={progress} />}
            {available && progress === null && (
              <>
                {!result.canInstall ? <p>Updates require an installed copy of Clip2Short.</p>
                  : blocked && <p>Finish active jobs and save or export your edits before updating.</p>}
                <div className="flex items-center gap-2">
                  {error ? <button className={action} onClick={check}>Check again</button>
                    : result.canInstall && !blocked && <button className={action} onClick={install}>Update and restart</button>}
                  <Popover.Close className="h-7 rounded px-2 hover:bg-[var(--surface-hover)]">Later</Popover.Close>
                </div>
              </>
            )}
            {error && <p role="alert">{error}</p>}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
