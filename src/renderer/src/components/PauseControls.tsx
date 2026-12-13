import { useEffect, useRef, useState } from 'react'
import { Popover } from '@base-ui/react/popover'
import { Play, Scissors, Square } from 'lucide-react'
import type {
  CaptionWord,
  ClipMetadata,
  EngineCapabilities,
  PauseEdit,
  PauseScan,
  SpeechRange,
  TrimRange
} from '@shared/types'
import { insideCut, overlapsPause, pauseCuts, removedSeconds, restorePause, speechInSelection } from '@shared/pauses'
import { trimTime } from '@shared/timeline'
import { HairlineSlider } from './HairlineSlider'

interface Props {
  clip: ClipMetadata
  trim: TrimRange
  words?: CaptionWord[]
  defaultTrack: number
  capabilities: EngineCapabilities | null
  preparing: boolean
  previewCut?: SpeechRange
  onPreview: (cut: SpeechRange) => void
  onStop: () => void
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
  previewCut,
  onPreview,
  onStop,
  onApply
}: Props) {
  const { pauses, startSec, endSec } = trim
  const [open, setOpen] = useState(false)
  const [detectorReady, setDetectorReady] = useState(false)
  const [track, setTrack] = useState<number>()
  const [padding, setPadding] = useState(pauses?.paddingSec ?? 1)
  const [scans, setScans] = useState<Record<number, PauseScan>>(() =>
    pauses?.scan ? { [pauses.audioIndex]: pauses.scan } : {}
  )
  const [review, setReview] = useState(false)
  const [kept, setKept] = useState<SpeechRange[]>(pauses?.restored ?? [])
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const job = useRef<string | null>(null)
  const selected = track ?? pauses?.audioIndex ?? defaultTrack
  const audioIndex = clip.audioTracks.find((t) => t.audioIndex === selected)?.audioIndex ?? 0
  const analysis = scans[audioIndex]
  const needsScan = !!analysis && (startSec < analysis.startSec || endSec > analysis.endSec)
  const speech = open && analysis ? speechInSelection(analysis, trim) : undefined
  const applied = pauses?.audioIndex === audioIndex && !review ? pauses : undefined
  const rows = open ? applied?.cuts ?? (speech ? pauseCuts(trim, speech, padding) : []) : []
  const isKept = (cut: SpeechRange) => !applied && kept.some((item) => overlapsPause(item, cut))
  const cuts = rows.filter((cut) => !isKept(cut))
  const unchanged = pauses?.audioIndex === audioIndex && pauses.paddingSec === padding &&
    pauses.scan === analysis && pauses.cuts.length === cuts.length &&
    cuts.every((cut, i) => cut.startSec === pauses.cuts[i].startSec && cut.endSec === pauses.cuts[i].endSec)
  const stop = () => {
    if (previewCut) onStop()
  }
  const installed = capabilities?.vadModelInstalled || detectorReady

  useEffect(
    () => () => {
      if (job.current) void window.clip2short.cancelJob(job.current)
      job.current = null
    },
    []
  )

  useEffect(() => {
    setReview(false)
    setKept(pauses?.restored ?? [])
    if (pauses) {
      setPadding(pauses.paddingSec)
      setTrack(pauses.audioIndex)
    }
  }, [pauses])

  // A new microphone choice sets the default for future scans without changing applied cuts.
  useEffect(() => {
    setTrack(undefined)
    setStatus('')
  }, [defaultTrack])

  const previewing = !!previewCut
  useEffect(() => {
    if (previewing) return onStop
  }, [previewing, onStop, startSec, endSec, pauses])

  const scan = async () => {
    stop()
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
      setScans((prev) => ({ ...prev, [audioIndex]: { startSec, endSec, speech: result } }))
      setReview(true)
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
    stop()
    onApply(edit)
    setOpen(false)
  }

  function description() {
    if (status) return status
    if (needsScan) return 'The selection includes audio outside the last scan. Scan again to check it.'
    if (!applied && !speech && !capabilities?.vadCliPath) return 'Reinstall Clip2Short to restore the speech detector.'
    if (!applied && !speech && !installed) return 'First use downloads a 0.9 MB speech detector.'
    if (!applied && !speech) return 'Analyze speech in the selected range.'
    if (!applied && !speech?.length) return 'No speech detected on this track.'
    if (!rows.length) return 'No pauses exceed the space you chose.'
    if (!cuts.length) return 'All pauses kept.'
    const count = cuts.length === 1 ? '1 cut saves' : `${cuts.length} cuts save`
    const summary = `${count} ${removedSeconds(cuts).toFixed(1)} seconds.`
    const omitted = words?.filter((word) => !word.deleted && insideCut(cuts, word)).length
    if (!omitted) return summary
    const label = omitted === 1 ? '1 caption word falls' : `${omitted} caption words fall`
    return `${summary} ${label} inside the cuts.`
  }

  if (!clip.audioTracks.length) return null
  return (
    <Popover.Root open={open} onOpenChange={(next) => {
      if (!next) {
        stop()
        if (pauses) {
          setReview(false)
          setPadding(pauses.paddingSec)
          setKept(pauses.restored ?? [])
          setTrack(pauses.audioIndex)
        }
      }
      setOpen(next)
    }}>
      <Popover.Trigger
        disabled={preparing}
        className={button + ' inline-flex items-center gap-1.5 tabular-nums'}
        title="Shorten pauses between spoken lines in the selection"
      >
        <Scissors aria-hidden="true" className="size-3.5" strokeWidth={1.5} />
        {needsScan
          ? 'Scan new audio'
          : pauses
          ? 'Pauses shortened by ' + removedSeconds(pauses.cuts).toFixed(1) + 's'
          : 'Shorten pauses'}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="end" alignOffset={144} sideOffset={8} className="z-50">
          <Popover.Popup
            data-pause-controls=""
            className="flex max-h-[var(--available-height)] w-80 flex-col overflow-y-auto gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--surface-base)] p-3 text-[12px] text-[var(--text-primary)]"
          >
            <Popover.Title className="text-[13px] font-medium">Shorten pauses</Popover.Title>
            <Popover.Description className="text-[var(--text-secondary)]">
              Play a join to hear the cut. Cuts affect the video and all audio tracks.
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
                    stop()
                    setReview(false)
                    setKept(Number(e.target.value) === pauses?.audioIndex ? pauses.restored ?? [] : [])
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
              onChange={(value) => {
                stop()
                setPadding(value)
                if (speech) setReview(true)
              }}
            />
            <p role="status" className={needsScan ? 'text-[var(--warning)]' : 'tabular-nums text-[var(--text-secondary)]'}>
              {description()}
            </p>
            {!busy && rows.length > 0 && (
              <ul aria-label={applied ? 'Applied cuts' : 'Proposed cuts'}
                className="max-h-40 shrink-0 overflow-y-auto border-y border-[var(--border-hairline)] py-1">
                {rows.map((cut) => {
                  const time = trimTime(cut.startSec)
                  const playing = previewCut?.startSec === cut.startSec && previewCut.endSec === cut.endSec
                  const keep = isKept(cut)
                  return (
                    <li key={cut.startSec} className="flex h-8 items-center gap-2 tabular-nums">
                      <button
                        type="button"
                        className="grid size-7 shrink-0 place-items-center rounded hover:bg-[var(--surface-hover)]"
                        aria-label={playing ? 'Stop preview' : 'Preview join at ' + time}
                        title={playing ? 'Stop preview' : 'Preview this join'}
                        onClick={() => playing ? onStop() : onPreview(cut)}
                      >
                        {playing ? <Square size={16} strokeWidth={1.5} /> : <Play size={16} strokeWidth={1.5} />}
                      </button>
                      <span>{time}</span>
                      <span className="text-[var(--text-secondary)]">
                        {keep ? 'Kept' : (cut.endSec - cut.startSec).toFixed(2) + ' s'}
                      </span>
                      <button
                        type="button"
                        aria-label={(applied ? 'Restore pause at ' : keep ? 'Cut pause at ' : 'Keep pause at ') + time}
                        className={button + ' ml-auto'}
                        onClick={() => {
                          stop()
                          if (applied) onApply(restorePause(applied, cut))
                          else setKept(keep ? kept.filter((item) => !overlapsPause(item, cut)) : [...kept, cut])
                        }}
                      >
                        {applied ? 'Restore' : keep ? 'Cut' : 'Keep'}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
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
                  {applied && speech ? (
                    <button className={button} onClick={() => { stop(); setReview(true) }}>
                      Review scan
                    </button>
                  ) : speech ? (
                    <button
                      className={button}
                      disabled={!cuts.length || unchanged}
                      onClick={() => apply({ audioIndex, paddingSec: padding, cuts, scan: analysis, restored: kept })}
                    >
                      Apply cuts
                    </button>
                  ) : (
                    <button className={button} disabled={!capabilities?.vadCliPath} onClick={scan}>
                      {needsScan ? 'Scan selection' : 'Find pauses'}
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
