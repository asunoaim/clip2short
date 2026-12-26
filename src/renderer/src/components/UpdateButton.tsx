import { Popover } from '@base-ui/react/popover'
import { RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { cn } from '@renderer/lib/cn'
import { primaryButton } from './StatusPrimitives'

type Result = Awaited<ReturnType<typeof window.clip2short.checkForUpdates>>

const laterKey = 'clip2short:update-later'
const retryKey = 'clip2short:update-retry'

function read(key: string) {
  try { return localStorage.getItem(key) } catch { return null }
}

function remember(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* The notice still works for this session. */ }
}

function limitMessage(retryAt: number | null) {
  const wait = 'GitHub paused update checks because it received too many requests.'
  if (!retryAt) return wait + ' Try again later or visit the download page.'
  const date = new Date(Math.ceil(retryAt / 60000) * 60000)
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, '\u00a0')
  return wait + ' Try again after ' + time + (date.toDateString() === new Date().toDateString()
    ? '.' : ' on ' + date.toLocaleDateString() + '.')
}

export function UpdateButton({ compact, blocked: blockReason }: { compact: boolean; blocked: string | null }) {
  const pending = useRef(false)
  const manual = useRef(false)
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<Result | 'checking' | 'failed'>('checking')
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [found, setFound] = useState(false)

  const [retryAt, setRetryAt] = useState<number | null>(null)
  useEffect(() => {
    if (!retryAt) return
    const timer = window.setTimeout(() => {
      setRetryAt(null)
      setError('You can check for updates again now.')
    }, retryAt - Date.now())
    return () => window.clearTimeout(timer)
  }, [retryAt])

  function showLimit(retryAt: number | null) {
    setRetryAt(retryAt)
    if (retryAt) remember(retryKey, String(retryAt))
    setError(limitMessage(retryAt))
    setResult('failed')
  }

  async function openRelease(version: string | null) {
    try {
      await window.clip2short.openRelease(version)
    } catch {
      setError('Could not open the release page. Check your default browser and try again.')
    }
  }

  async function check() {
    if (pending.current) return
    const retryAt = Number(read(retryKey))
    if (retryAt > Date.now() && Number.isFinite(new Date(retryAt).getTime())) {
      showLimit(retryAt)
      return
    }
    pending.current = true
    setResult('checking')
    setError('')
    try {
      const release = await window.clip2short.checkForUpdates()
      if (release.retryAt !== undefined) {
        showLimit(release.retryAt)
        return
      }
      setResult(release)
      if (release.update && !manual.current && read(laterKey) !== release.update) setOpen(true)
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
    if (pending.current || blockReason || typeof result !== 'object' || !result.update) return
    pending.current = true
    setProgress(0)
    setError('')
    const unsubscribe = window.clip2short.onUpdateProgress(setProgress)
    try {
      const outcome = await window.clip2short.installUpdate(result.update)
      if (outcome === 'restarting') return
      if (typeof outcome === 'object') showLimit(outcome.retryAt)
      else setError('The restart stopped to protect your work. Try again when ready.')
    } catch {
      setError('Could not download or verify the update. Check for updates again.')
    } finally {
      unsubscribe()
      pending.current = false
      setProgress(null)
    }
  }

  const available = typeof result === 'object' ? result.update : null
  // Without an update there is nothing to do here. Once found, the button stays while a new check runs.
  if (available && !found) setFound(true)
  if (!found) return null
  const label = progress !== null ? `Updating ${progress}%`
    : 'Update available'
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
        {compact && (
          <span className="tabular-nums xl:hidden">{progress !== null ? progress + '%' : 'Update'}</span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="end" sideOffset={8} className="z-50">
          <Popover.Popup initialFocus={manual.current} className="flex w-72 flex-col items-start gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--surface-base)] p-3 text-[12px] text-[var(--text-primary)] tabular-nums">
            <Popover.Title className="text-[13px] font-medium">Clip2Short updates</Popover.Title>
            <Popover.Description role="status" className="text-pretty text-[var(--text-secondary)]">
              {progress === 100 ? 'Verifying the installer before restart…'
                : progress !== null ? `Downloading update… ${progress}%`
                : result === 'checking' ? 'Checking GitHub for updates…'
                : result === 'failed' ? error || 'Could not reach GitHub. Check your connection and try again.'
                : result.update ? `Version ${result.update} is available. You have ${result.current}.`
                : `Clip2Short ${result.current} is up to date.`}
            </Popover.Description>
            {progress !== null && <progress className="w-full" aria-label="Update download" max={100} value={progress} />}
            {result === 'failed' && (
              <div className="flex gap-2">
                {!retryAt && <button className={action} onClick={check}>Try again</button>}
                <button className={action} onClick={() => openRelease(null)}>Download page</button>
              </div>
            )}
            {typeof result === 'object' && result.update && progress === null && (
              <>
                {!result.canInstall ? <p>Download the Windows installer to update this copy.</p>
                  : blockReason && <p role="status">{blockReason}</p>}
                <button className="text-[var(--accent)] hover:underline" onClick={() => openRelease(result.update)}>
                  {result.canInstall ? 'Read release notes' : 'Download and release notes'}
                </button>
                <div className="flex items-center gap-2">
                  {error ? <button className={action} onClick={check}>Check again</button>
                    : result.canInstall && !blockReason && <button className={cn(primaryButton, 'h-7 rounded px-2')} onClick={install}>Update and restart</button>}
                  <Popover.Close className={action} onClick={() => remember(laterKey, result.update!)}>Later</Popover.Close>
                </div>
                {error && <p role="alert">{error}</p>}
              </>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
