import { useEffect, useMemo, useRef, useState } from 'react'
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
  onSuggestions: (cuts: SpeechRange[] | null) => void
  onPreview: (cut: SpeechRange) => void
  onStop: () => void
  onApply: (edit?: PauseEdit) => void
}

const base =
  'h-7 rounded border border-[var(--border-strong)] px-2 text-[12px] disabled:opacity-50'
const button = base + ' enabled:hover:bg-[var(--surface-hover)]'
const primary = base + ' bg-[var(--accent)] text-[var(--accent-foreground)] enabled:hover:bg-[var(--accent-hover)]'

export function PauseControls({
  clip,
  trim,
  words,
  defaultTrack,
  capabilities,
  preparing,
  previewCut,
  onPreview,
  onSuggestions,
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
  const [restored, setRestored] = useState(false)
  const [kept, setKept] = useState<SpeechRange[]>(pauses?.restored ?? [])
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const job = useRef<string | null>(null)
  const selected = track ?? pauses?.audioIndex ?? defaultTrack
  const audioIndex = clip.audioTracks.find((t) => t.audioIndex === selected)?.audioIndex ?? 0
  const analysis = scans[audioIndex]
  const needsScan = !!analysis && (startSec < analysis.startSec || endSec > analysis.endSec)
  const speech = useMemo(() => open && analysis
    ? speechInSelection(analysis, { startSec, endSec }) : undefined,
    [open, analysis, startSec, endSec])
  const applied = pauses?.audioIndex === audioIndex && !review ? pauses : undefined
  const showRestored = restored && !pauses && !review && !!speech
  const rows = useMemo(() => open && !showRestored
    ? applied?.cuts ?? (speech ? pauseCuts({ startSec, endSec }, speech, padding) : []) : [],
    [open, showRestored, applied, speech, startSec, endSec, padding])
  const cuts = useMemo(() => applied ? rows : rows.filter(
    cut => !kept.some(item => overlapsPause(item, cut))
  ), [rows, applied, kept])
  useEffect(() => {
    onSuggestions(open && speech && !applied && !showRestored && !busy ? cuts : null)
  }, [open, speech, applied, showRestored, cuts, busy, onSuggestions])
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
      setRestored(false)
      setPadding(pauses.paddingSec)
      setTrack(pauses.audioIndex)
    }
  }, [pauses])

  // A new microphone choice sets the default for future scans without changing applied cuts.
  useEffect(() => {
    setTrack(undefined)
    setRestored(false)
    setStatus('')
  }, [defaultTrack])

  useEffect(() => { setRestored(false) }, [startSec, endSec])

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
      setRestored(false)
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
    if (!edit) {
      setRestored(true)
      setStatus('')
      setReview(false)
    }
    onApply(edit)
    if (edit) setOpen(false)
  }

  function description() {
    if (status) return status
    if (restored && !pauses && !review) return showRestored
      ? 'All pauses restored. Review suggestions to try different cuts.' : 'All pauses restored.'
    if (needsScan) return 'The selection includes audio outside the last scan. Scan again to check it.'
    if (!applied && !speech && !capabilities?.vadCliPath) return 'Reinstall Clip2Short to restore the speech detector.'
    if (!applied && !speech && !installed) return 'First use downloads a 0.9 MB speech detector.'
    if (!applied && !speech) return 'Analyze speech in the selected range.'
    if (!applied && !speech?.length) return 'No speech detected on this track.'
    if (!rows.length) return 'No pauses exceed the space you chose.'
    if (!cuts.length) return 'All pauses kept.'
    const count = cuts.length === 1 ? '1 cut saves' : `${cuts.length} cuts save`
    const length = (endSec - startSec - removedSeconds(cuts)).toFixed(1) + ' s'
    const summary = count + ' ' + removedSeconds(cuts).toFixed(1) + ' s. ' +
      (applied ? 'Export length ' : 'Length after cuts ') + length + '.'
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
            className="flex max-h-[var(--available-height)] w-[360px] flex-col overflow-y-auto gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--surface-base)] p-3 text-[12px] text-[var(--text-primary)]"
          >
            <Popover.Title className="text-[13px] font-medium">Shorten pauses</Popover.Title>
            <Popover.Description className="text-[var(--text-secondary)]">
              {applied ? 'Striped sections are cut from the video and all audio tracks.'
                : 'Press play beside a cut to hear it. Dashed sections stay in the video and audio until you apply the cuts.'}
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
                    setRestored(false)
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
              label="Silence before and after each line"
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
                  const keep = !cuts.includes(cut)
                  return (
                    <li key={cut.startSec} className="flex h-8 items-center gap-2 tabular-nums">
                      <button
                        type="button"
                        className="grid size-7 shrink-0 place-items-center rounded hover:bg-[var(--surface-hover)]"
                        aria-label={playing ? 'Stop preview' : 'Preview cut at ' + time}
                        title={playing ? 'Stop preview' : 'Hear how this cut sounds'}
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
                          if (applied && applied.cuts.length === 1) apply()
                          else if (applied) onApply(restorePause(applied, cut))
                          else setKept(keep ? kept.filter((item) => !overlapsPause(item, cut)) : [...kept, cut])
                        }}
                      >
                        {applied ? 'Restore pause' : keep ? 'Suggest cut' : 'Keep pause'}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              {pauses && !busy && (
                <button className={button + ' mr-auto'} onClick={() => apply()}>
                  Restore all pauses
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
                  {(applied || showRestored) && speech ? (
                    <button className={button} onClick={() => { stop(); setReview(true) }}>
                      Review suggestions
                    </button>
                  ) : speech ? (
                    <button
                      className={primary}
                      disabled={!cuts.length || unchanged}
                      onClick={() => apply({ audioIndex, paddingSec: padding, cuts, scan: analysis, restored: kept })}
                    >
                      Apply cuts
                    </button>
                  ) : (
                    <button className={primary} disabled={!capabilities?.vadCliPath} onClick={scan}>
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
