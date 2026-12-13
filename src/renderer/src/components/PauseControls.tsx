import { useEffect, useRef, useState } from 'react'
import { Popover } from '@base-ui/react/popover'
import { Scissors } from 'lucide-react'
import type {
  CaptionWord,
  ClipMetadata,
  EngineCapabilities,
  PauseEdit,
  SpeechRange,
  TrimRange
} from '@shared/types'
import { insideCut, pauseCuts, removedSeconds } from '@shared/pauses'
import { HairlineSlider } from './HairlineSlider'

interface Props {
  clip: ClipMetadata
  trim: TrimRange
  words?: CaptionWord[]
  defaultTrack: number
  capabilities: EngineCapabilities | null
  preparing: boolean
  onApply: (edit?: PauseEdit) => void
}

const button =
  'h-7 rounded border border-[var(--border-strong)] px-2 text-[12px] enabled:hover:bg-[var(--surface-hover)] disabled:opacity-50'

export function PauseControls({
  clip,
  trim,
  words,
  defaultTrack,
  capabilities,
  preparing,
  onApply
}: Props) {
  const { pauses, startSec, endSec } = trim
  const [open, setOpen] = useState(false)
  const [detectorReady, setDetectorReady] = useState(false)
  const [track, setTrack] = useState<number>()
  const [padding, setPadding] = useState(pauses?.paddingSec ?? 1)
  const [speech, setSpeech] = useState<SpeechRange[]>()
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const job = useRef<string | null>(null)
  const selected = track ?? pauses?.audioIndex ?? defaultTrack
  const audioIndex = clip.audioTracks.find((t) => t.audioIndex === selected)?.audioIndex ?? 0
  const cuts = speech ? pauseCuts(trim, speech, padding) : []
  const unchanged =
    pauses?.audioIndex === audioIndex &&
    pauses.paddingSec === padding &&
    JSON.stringify(pauses.cuts) === JSON.stringify(cuts)
  const installed = capabilities?.vadModelInstalled || detectorReady

  useEffect(
    () => () => {
      if (job.current) void window.clip2short.cancelJob(job.current)
      job.current = null
    },
    []
  )

  useEffect(() => {
    if (!pauses) return
    setPadding(pauses.paddingSec)
    if (track !== undefined && pauses.audioIndex !== track) {
      setSpeech(undefined)
      setTrack(pauses.audioIndex)
    }
  }, [pauses])

  const scan = async () => {
    const id = crypto.randomUUID()
    job.current = id
    setBusy(true)
    setStatus(installed ? 'Finding speech…' : 'Setting up speech detection…')
    const off = window.clip2short.onProgress((progress) => {
      if (progress.jobId === id && job.current === id) {
        setStatus(progress.stage + ' ' + Math.round(progress.percent) + '%')
      }
    })
    try {
      const result = await window.clip2short.detectSpeech(
        { filePath: clip.filePath, audioIndex, startSec, endSec },
        id
      )
      if (job.current !== id) return
      setDetectorReady(true)
      setTrack(audioIndex)
      setSpeech(result)
      setStatus('')
    } catch {
      if (job.current === id) {
        setStatus(
          installed
            ? 'Could not read speech. Try another track.'
            : 'Setup or analysis failed. Check your connection and retry.'
        )
      }
    } finally {
      off()
      if (job.current === id) {
        job.current = null
        setBusy(false)
      }
    }
  }

  const apply = (edit?: PauseEdit) => {
    onApply(edit)
    setOpen(false)
  }

  function description() {
    if (status) return status
    if (!capabilities?.vadCliPath) return 'Reinstall Clip2Short to restore the speech detector.'
    if (!installed) return 'First use downloads a 0.9 MB speech detector.'
    if (!speech) return pauses
      ? 'Find pauses again to check the current selection.'
      : 'Analyze speech in the selected range.'
    if (!speech.length) return 'No speech detected on this track.'
    if (!cuts.length) return 'No pauses exceed the space you chose.'
    const count = cuts.length === 1 ? '1 cut saves' : `${cuts.length} cuts save`
    const summary = `${count} ${removedSeconds(cuts).toFixed(1)} seconds.`
    const omitted = words?.filter((word) => !word.deleted && insideCut(cuts, word)).length
    if (!omitted) return summary
    const label = omitted === 1 ? '1 caption word falls' : `${omitted} caption words fall`
    return `${summary} ${label} inside the cuts.`
  }

  if (!clip.audioTracks.length) return null
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        disabled={preparing}
        className={button + ' inline-flex items-center gap-1.5 tabular-nums'}
        title="Shorten pauses between spoken lines in the selection"
      >
        <Scissors aria-hidden="true" className="size-3.5" strokeWidth={1.5} />
        {pauses
          ? 'Pauses shortened by ' + removedSeconds(pauses.cuts).toFixed(1) + 's'
          : 'Shorten pauses'}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" sideOffset={8} className="z-50">
          <Popover.Popup
            data-pause-controls=""
            className="flex w-72 flex-col gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--surface-base)] p-3 text-[12px] text-[var(--text-primary)]"
          >
            <Popover.Title className="text-[13px] font-medium">Shorten pauses</Popover.Title>
            <Popover.Description className="text-[var(--text-secondary)]">
              Keep space before and after speech. Cuts affect the video and all audio tracks.
            </Popover.Description>
            {clip.audioTracks.length > 1 && (
              <label className="flex items-center justify-between gap-2">
                <span className="shrink-0">Speech track</span>
                <select
                  className="h-7 min-w-0 truncate rounded border border-[var(--border-strong)] bg-[var(--surface-raised)] px-1"
                  value={audioIndex}
                  disabled={busy}
                  onChange={(e) => {
                    setTrack(Number(e.target.value))
                    setSpeech(undefined)
                    setStatus('')
                  }}
                >
                  {clip.audioTracks.map((t) => (
                    <option key={t.audioIndex} value={t.audioIndex}>
                      {t.title || 'Track ' + (t.audioIndex + 1)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <HairlineSlider
              label="Keep on each side"
              min={0}
              max={2}
              step={0.1}
              defaultValue={1}
              display={padding.toFixed(1) + ' s'}
              value={padding}
              onChange={setPadding}
            />
            <p role="status" className="tabular-nums text-[var(--text-secondary)]">
              {description()}
            </p>
            <div className="flex items-center justify-end gap-2">
              {pauses && !busy && (
                <button className={button + ' mr-auto'} onClick={() => apply()}>
                  Remove cuts
                </button>
              )}
              {busy ? (
                <button
                  className={button}
                  onClick={() => {
                    if (job.current) void window.clip2short.cancelJob(job.current)
                    job.current = null
                    setBusy(false)
                    setStatus('')
                  }}
                >
                  Cancel
                </button>
              ) : (
                <>
                  <Popover.Close className={button}>Close</Popover.Close>
                  {speech ? (
                    <button
                      className={button}
                      disabled={!cuts.length || unchanged}
                      onClick={() => apply({ audioIndex, paddingSec: padding, cuts })}
                    >
                      Apply cuts
                    </button>
                  ) : (
                    <button className={button} disabled={!capabilities?.vadCliPath} onClick={scan}>
                      Find pauses
                    </button>
                  )}
                </>
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
