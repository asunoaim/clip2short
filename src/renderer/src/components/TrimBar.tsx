import { memo, useEffect, useRef, useState } from 'react'
import { Pause, Play, Square, SkipBack, SkipForward, Volume1, Volume2, VolumeX, ZoomIn, ZoomOut } from 'lucide-react'
import type { SpeechRange, TrimRange } from '@shared/types'
import { clamp } from '@shared/layout'
import { outputDuration } from '@shared/pauses'
import { SHORT_MAX_DURATION_SEC, lastSeconds, formatCompactDuration } from '@shared/timecode'
import { moveEdge, position, rulerTicks, stepFrame, timelineView, trimTime, visiblePeaks, zoomAt, type Edge } from '@shared/timeline'
import { cn } from '@renderer/lib/cn'
import { blurActive } from '@renderer/lib/editorKeys'
import type { PlaybackClock } from '@renderer/lib/playbackClock'
import { SliderInput } from './HairlineSlider'
import { TrimTimeField } from './TrimTimeField'

interface PreviewVolumeProps {
  volume: number
  onChange: (volume: number) => void
  onToggleMute: () => void
}

interface TrimBarProps {
  fps: number
  previewFps?: number
  pauseControls: (onSuggestions: (cuts: SpeechRange[] | null) => void) => React.ReactNode
  durationSec: number
  playbackClock: PlaybackClock
  videoEl: HTMLVideoElement | null
  isPlaying: boolean
  playQueued: boolean
  previewVolume?: PreviewVolumeProps
  trim: TrimRange
  waveform: number[]
  onTogglePlay: () => void
  onSeek: (sec: number) => void
  onScrubStart?: () => void
  onScrubEnd?: () => void
  onStepFrame: (deltaFrames: number) => void
  onTrimLiveChange: (trim: TrimRange) => void
  onTrimCommit: (trim: TrimRange) => void
}

const stepBtnClass =
  'pressable inline-flex size-7 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
const toolBtnClass =
  'inline-flex h-7 min-w-7 items-center justify-center rounded px-1.5 hover:bg-[var(--surface-hover)] disabled:opacity-40'

function PreviewVolume({ volume, onChange, onToggleMute }: PreviewVolumeProps) {
  const Icon = volume === 0 ? VolumeX : volume <= 50 ? Volume1 : Volume2
  const action = volume === 0 ? 'Unmute preview' : 'Mute preview'
  const display = `${volume}%`

  return (
    <div className="ml-3 flex items-center gap-2 text-[var(--text-secondary)]">
      <button
        type="button"
        aria-label={action}
        title={action + '. Export volume stays the same.'}
        className={toolBtnClass}
        onClick={onToggleMute}
      >
        <Icon aria-hidden="true" className="size-4" strokeWidth={1.5} />
      </button>
      <div className="mr-1.5 w-20 xl:w-24" title="Preview volume only. Double-click to reset to 100%.">
        <SliderInput
          label="Preview volume"
          value={volume}
          min={0}
          max={100}
          step={5}
          fineStep={1}
          defaultValue={100}
          display={display}
          onChange={onChange}
        />
      </div>
      <span className="w-[4ch] text-right font-mono text-[12px] tabular-nums">{display}</span>
    </div>
  )
}

export const TrimBar = memo(function TrimBar({
  fps, previewFps, pauseControls, durationSec, playbackClock, videoEl,
  isPlaying, playQueued, previewVolume, trim, waveform, onTogglePlay, onSeek, onScrubStart, onScrubEnd,
  onStepFrame, onTrimLiveChange, onTrimCommit
}: TrimBarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const playheadRef = useRef<HTMLDivElement | null>(null)
  const timecodeRef = useRef<HTMLSpanElement | null>(null)
  const lastTimecodeTextRef = useRef<string>('')
  const dragRef = useRef<{ mode: 'scrub' | Edge; startX: number; edgeTime: number; moved: boolean } | null>(null)
  const pendingSeekRef = useRef<number | null>(null)
  const seekRafRef = useRef<number | null>(null)
  const latestTrimRef = useRef(trim)
  latestTrimRef.current = trim

  const safeDur = Math.max(0.1, durationSec)
  const [view, setView] = useState(() => timelineView(safeDur, 0, safeDur))
  const [width, setWidth] = useState(1000)
  const [suggestions, setSuggestions] = useState<SpeechRange[] | null>(null)
  const ticks = rulerTicks(view, width)
  const fractions = ticks.length > 1 && ticks[1] - ticks[0] < 0.999
  const ratesDiffer = previewFps && Math.abs(previewFps - fps) > 0.1
  const stepHint = ratesDiffer ? ' The preview can repeat or skip frames.' : ''
  const percent = (sec: number) => 100 * position(view, sec)
  const visible = (pct: number) => clamp(pct, 0, 100)

  useEffect(() => {
    const track = trackRef.current
    if (!track) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      if (dragRef.current) return
      const rect = track.getBoundingClientRect()
      const ratio = clamp((event.clientX - rect.left) / rect.width, 0, 1)
      const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY)
      const delta = (horizontal ? event.deltaX : event.deltaY) * (event.deltaMode ? 16 : 1)
      setView((v) =>
        event.shiftKey || horizontal
          ? timelineView(safeDur, v.start + (delta / rect.width) * v.span, v.span)
          : zoomAt(v, safeDur, ratio, Math.pow(2, delta / 240))
      )
    }
    track.addEventListener('wheel', wheel, { passive: false })
    return () => track.removeEventListener('wheel', wheel)
  }, [safeDur])

  // Only draw bars in the visible interval.
  useEffect(() => {
    const canvas = waveCanvasRef.current
    if (!canvas) return
    const drawWaveform = () => {
      const rect = canvas.getBoundingClientRect()
      const cssW = Math.max(1, rect.width)
      const cssH = Math.max(1, rect.height)
      const dpr = clamp(window.devicePixelRatio || 1, 1, 2)
      const backingW = Math.round(cssW * dpr)
      const backingH = Math.round(cssH * dpr)
      if (canvas.width !== backingW || canvas.height !== backingH) {
        canvas.width = backingW
        canvas.height = backingH
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.save()
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, cssW, cssH)

      setWidth(cssW)
      const count = Math.max(1, Math.floor(cssW / 4))
      if (waveform.length) {
        const peaks = visiblePeaks(waveform, safeDur, view, count)
        ctx.fillStyle = getComputedStyle(canvas).getPropertyValue('--text-muted').trim() || '#80848e'
        ctx.globalAlpha = 0.45
        const gap = count > 1 ? 2 : 0
        const barW = Math.max(1, (cssW - gap * (count - 1)) / count)
        const radius = barW / 2
        ctx.beginPath()
        for (let i = 0; i < count; i++) {
          const barH = Math.max(2, cssH * clamp(peaks[i] * 0.82, 0.1, 0.82))
          const x = i * (barW + gap)
          const y = (cssH - barH) / 2
          if (barW >= 1.5 && typeof ctx.roundRect === 'function') ctx.roundRect(x, y, barW, barH, radius)
          else ctx.rect(x, y, barW, barH)
        }
        ctx.fill()
      }
      ctx.restore()
    }

    drawWaveform()
    const observer = new ResizeObserver(drawWaveform)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [waveform, safeDur, view])

  // Drive playhead position and timecode directly in DOM without re-rendering React
  useEffect(() => {
    const applyTime = (sec: number) => {
      const clamped = clamp(Number.isFinite(sec) ? sec : 0, 0, safeDur)
      const pct = position(view, clamped) * 100
      if (playheadRef.current) {
        playheadRef.current.hidden = pct < 0 || pct > 100
        playheadRef.current.style.left = `${pct}%`
      }
      const formatted = trimTime(clamped)
      if (timecodeRef.current && formatted !== lastTimecodeTextRef.current) {
        lastTimecodeTextRef.current = formatted
        timecodeRef.current.textContent = formatted
      }
    }

    applyTime(playbackClock.get())
    const unsub = playbackClock.subscribe(applyTime)
    let rafId: number | null = null
    if (isPlaying && videoEl) {
      const tick = () => {
        if (!videoEl.paused && Number.isFinite(videoEl.currentTime)) applyTime(videoEl.currentTime)
        rafId = requestAnimationFrame(tick)
      }
      rafId = requestAnimationFrame(tick)
    }
    return () => {
      unsub()
      if (rafId !== null) cancelAnimationFrame(rafId)
    }
  }, [playbackClock, safeDur, isPlaying, videoEl, view])

  useEffect(() => () => {
    if (seekRafRef.current !== null) cancelAnimationFrame(seekRafRef.current)
  }, [])

  const deliverPendingSeek = () => {
    if (pendingSeekRef.current === null) return
    const target = pendingSeekRef.current
    pendingSeekRef.current = null
    onSeek(target)
  }

  const scheduleSeek = (sec: number) => {
    pendingSeekRef.current = sec
    if (seekRafRef.current !== null) return
    seekRafRef.current = requestAnimationFrame(() => {
      seekRafRef.current = null
      deliverPendingSeek()
    })
  }

  const flushPendingSeek = () => {
    if (seekRafRef.current !== null) {
      cancelAnimationFrame(seekRafRef.current)
      seekRafRef.current = null
    }
    deliverPendingSeek()
  }

  const clipLength = Math.max(0, outputDuration(trim))
  const overShortLimit = clipLength > SHORT_MAX_DURATION_SEC + 0.05

  const clientXToSec = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect) return 0
    return view.start + clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1) * view.span
  }

  const startDrag = (e: React.PointerEvent, mode: 'scrub' | Edge) => {
    e.preventDefault()
    e.stopPropagation()
    blurActive(e.currentTarget)
    const target = e.currentTarget as HTMLElement
    if (mode !== 'scrub') target.focus({ preventScroll: true })
    target.setPointerCapture(e.pointerId)
    dragRef.current = {
      mode,
      startX: e.clientX,
      edgeTime: mode === 'start' ? trim.startSec : trim.endSec,
      moved: mode === 'scrub'
    }
    onScrubStart?.()
    if (mode === 'scrub') onSeek(clientXToSec(e.clientX))
  }

  const handlePointerMove = (e: React.PointerEvent) => {
    e.stopPropagation()
    const drag = dragRef.current
    if (!drag) return
    if (drag.mode === 'scrub') {
      scheduleSeek(clientXToSec(e.clientX))
      return
    }
    if (!drag.moved && Math.abs(e.clientX - drag.startX) < 2) return
    drag.moved = true
    const sec = clamp(drag.edgeTime + ((e.clientX - drag.startX) / width) * view.span, view.start, view.start + view.span)
    const next = moveEdge(latestTrimRef.current, drag.mode, sec, safeDur)
    latestTrimRef.current = next
    onTrimLiveChange(next)
    scheduleSeek(drag.mode === 'start' ? next.startSec : next.endSec)
  }

  const handlePointerUp = (e: React.PointerEvent) => {
    e.stopPropagation()
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    flushPendingSeek()
    if (drag.mode !== 'scrub' && drag.moved) onTrimCommit(latestTrimRef.current)
    onScrubEnd?.()
  }

  const changeEdge = (edge: Edge, time: number) => {
    const next = moveEdge(trim, edge, time, safeDur)
    const target = edge === 'start' ? next.startSec : next.endSec
    if (next.startSec !== trim.startSec || next.endSec !== trim.endSec) onTrimCommit(next)
    onSeek(target)
    if (target < view.start || target > view.start + view.span) {
      setView(timelineView(safeDur, target - view.span / 2, view.span))
    }
  }

  const handleTrimKeyDown = (e: React.KeyboardEvent, which: Edge) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    e.stopPropagation()
    const time = trim[which === 'start' ? 'startSec' : 'endSec']
    const direction = e.key === 'ArrowRight' ? 1 : -1
    changeEdge(which, e.shiftKey ? time + direction : stepFrame(time, direction, fps))
  }

  const startPct = percent(trim.startSec)
  const endPct = percent(trim.endSec)
  const narrow = ((endPct - startPct) * width) / 100 < 24
  const initialPlayheadPct = percent(playbackClock.get())
  const zoom = (factor: number) => {
    const ratio = position(view, playbackClock.get())
    setView(zoomAt(view, safeDur, ratio >= 0 && ratio <= 1 ? ratio : 0.5, factor))
  }

  return (
    <footer className="flex shrink-0 flex-col gap-1 border-t border-[var(--border-hairline)] bg-[var(--surface-base)] px-4 py-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Previous source frame"
            title={'Previous source frame (←).' + stepHint}
            onClick={() => onStepFrame(-1)}
            className={stepBtnClass}
          >
            <SkipBack className="size-3.5" strokeWidth={1.5} />
          </button>

          <button
            type="button"
            aria-label={playQueued ? 'Cancel queued playback' : isPlaying ? 'Pause' : 'Play'}
            title={playQueued ? 'Cancel queued playback' : isPlaying ? 'Pause' : 'Play'}
            onClick={onTogglePlay}
            className="pressable inline-flex size-7 items-center justify-center rounded bg-[var(--surface-raised)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            {playQueued ? <Square className="size-3.5" strokeWidth={1.75} />
              : isPlaying ? <Pause className="size-3.5" strokeWidth={1.75} />
              : <Play className="size-3.5" strokeWidth={1.75} />}
          </button>

          <button
            type="button"
            aria-label="Next source frame"
            title={'Next source frame (→).' + stepHint}
            onClick={() => onStepFrame(1)}
            className={stepBtnClass}
          >
            <SkipForward className="size-3.5" strokeWidth={1.5} />
          </button>

          <span ref={timecodeRef} className="ml-2 font-mono text-[12px] tabular-nums text-[var(--text-primary)]">
            {trimTime(playbackClock.get())}
          </span>
          <span className="font-mono text-[12px] tabular-nums text-[var(--text-muted)]">
            / {trimTime(durationSec)}
          </span>
          {previewVolume && <PreviewVolume {...previewVolume} />}
        </div>

        <div className="flex items-center gap-2 text-[12px] xl:gap-4">
          {pauseControls(setSuggestions)}
          <div role="group" aria-label="Select end of recording" className="flex items-center gap-1">
            <span className="mr-1 text-[var(--text-secondary)]">Last</span>
            {[15, 30, 60].map((seconds) => {
              const range = lastSeconds(durationSec, seconds)
              const selected = trim.startSec === range.startSec && trim.endSec === range.endSec
              return (
                <button
                  key={seconds}
                  type="button"
                  aria-label={`Select last ${seconds} seconds`}
                  aria-pressed={selected && durationSec >= seconds}
                  disabled={durationSec < seconds}
                  className="pressable h-7 min-w-10 rounded border border-[var(--border-strong)] px-2 tabular-nums hover:bg-[var(--surface-hover)] aria-pressed:border-[var(--accent)] disabled:pointer-events-none disabled:opacity-40"
                  onClick={() => {
                    if (!selected) onTrimCommit(range)
                    if (view.span < safeDur) setView(timelineView(safeDur, range.startSec, seconds))
                    onSeek(range.startSec)
                  }}
                >
                  {seconds}s
                </button>
              )
            })}
          </div>
          {durationSec > SHORT_MAX_DURATION_SEC && trim.endSec === durationSec &&
            Math.abs(trim.startSec - (durationSec - SHORT_MAX_DURATION_SEC)) < 0.001 && (
            <span title="Last 3 minutes selected" className="text-[var(--text-secondary)]">
              Last 3 min<span className="max-xl:sr-only"> selected</span>
            </span>
          )}
          <div
            title={
              overShortLimit
                ? "Longer than 3 minutes: YouTube and Instagram won't post this as a Short or Reel"
                : 'YouTube Shorts and Instagram Reels allow up to 3 minutes'
            }
            className={cn(
              'rounded border px-2 py-0.5 font-mono text-[12px] tabular-nums',
              overShortLimit
                ? 'border-[var(--warning)]/50 bg-[var(--warning)]/10 text-[var(--warning)]'
                : 'border-[var(--border-hairline)] bg-[var(--surface-raised)] text-[var(--text-primary)]'
            )}
          >
            Export {formatCompactDuration(clipLength)}{overShortLimit && ' · over 3 min'}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-3 text-[12px] text-[var(--text-secondary)]">
        {(['start', 'end'] as const).map((edge) => (
          <TrimTimeField
            key={edge}
            edge={edge}
            seconds={edge === 'start' ? trim.startSec : trim.endSec}
            onChange={(time) => changeEdge(edge, time)}
            fps={fps}
            trim={trim}
            duration={durationSec}
          />
        ))}
        {view.span >= safeDur ? (
          <span className="min-w-0 flex-1 truncate text-center text-[var(--text-muted)]" title={'Step by source frame.' + stepHint}>
            {ratesDiffer ? 'Source ' + Math.round(fps) + ' fps · Preview ' + Math.round(previewFps) + ' fps' : ''}
          </span>
        ) : (
          <input
            type="range"
            aria-label="Pan timeline"
            aria-valuetext={trimTime(view.start)}
            min={0}
            max={safeDur - view.span}
            step="any"
            value={view.start}
            className="timeline-pan mx-2 h-7 min-w-0 flex-1"
            style={{ '--pan-width': `${(view.span / safeDur) * 100}%` } as React.CSSProperties}
            title="Pan timeline or hold Shift and scroll over the waveform"
            onChange={(e) => setView(timelineView(safeDur, Number(e.target.value), view.span))}
          />
        )}
        <div className="flex items-center gap-1">
          <button type="button" className={toolBtnClass} aria-label="Zoom out" title="Zoom out"
            disabled={view.span >= safeDur} onClick={() => zoom(2)}>
            <ZoomOut className="size-4" strokeWidth={1.5} />
          </button>
          <button type="button" className={toolBtnClass} aria-label="Zoom in" title="Zoom in"
            disabled={view.span <= 0.5} onClick={() => zoom(0.5)}>
            <ZoomIn className="size-4" strokeWidth={1.5} />
          </button>
          <button type="button" className={toolBtnClass}
            onClick={() => setView(timelineView(safeDur, trim.startSec, trim.endSec - trim.startSec))}>
            Zoom to selection
          </button>
          <button type="button" className={toolBtnClass} disabled={view.span >= safeDur}
            onClick={() => setView(timelineView(safeDur, 0, safeDur))}>
            Zoom out to full clip
          </button>
        </div>
      </div>

      {/* Keep the handles outside the clipped waveform so both edges remain draggable. */}
      <div
        ref={trackRef}
        onPointerDown={(e) => startDrag(e, 'scrub')}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative mt-5 h-11 w-full cursor-pointer"
      >
        <div aria-hidden="true" className="absolute -top-5 h-5 w-full overflow-hidden font-mono text-[12px] tabular-nums text-[var(--text-secondary)]">
          {ticks.map((time) => (
            <span key={time} style={{ left: `${percent(time)}%` }}
              className="absolute bottom-0 whitespace-nowrap border-l border-[var(--border-strong)] pl-1">
              {width * (1 - position(view, time)) >= 94 && (fractions ? trimTime(time) : trimTime(time).split('.')[0])}
            </span>
          ))}
        </div>
        <div className="relative flex h-full w-full items-center overflow-hidden rounded-md bg-[var(--surface-backdrop)]">
          <canvas ref={waveCanvasRef} aria-hidden="true" className="pointer-events-none block h-full w-full" />

          {(suggestions ?? trim.pauses?.cuts)?.filter((cut) => cut.endSec > view.start && cut.startSec < view.start + view.span).map((cut) => (
            <div
              key={cut.startSec}
              aria-hidden="true"
              data-cut={suggestions ? 'suggested' : 'applied'}
              className={cn(
                'pointer-events-none absolute inset-y-0 border-x-2',
                suggestions
                  ? 'border-dashed border-[var(--warning)] bg-[var(--warning)]/20'
                  : 'border-[var(--accent)] bg-[repeating-linear-gradient(135deg,#090b0dee_0_4px,#22415aee_4px_7px)]'
              )}
              style={{ left: `${percent(cut.startSec)}%`, width: `${((cut.endSec - cut.startSec) / view.span) * 100}%` }}
            />
          ))}
          <div style={{ width: `${visible(startPct)}%` }} className="pointer-events-none absolute inset-y-0 left-0 bg-black/55" />
          <div style={{ width: `${100 - visible(endPct)}%` }} className="pointer-events-none absolute inset-y-0 right-0 bg-black/55" />
          <div
            style={{ left: `${visible(startPct)}%`, width: `${visible(endPct) - visible(startPct)}%` }}
            className="pointer-events-none absolute inset-y-0 border-y-2 border-[var(--accent)]"
          />
        </div>

        {/* In & Out handles: generous 24px hit area around crisp 10px visual grip */}
        {(['start', 'end'] as const).map((edge) => {
          const isStart = edge === 'start'
          const pct = isStart ? startPct : endPct
          const val = isStart ? trim.startSec : trim.endSec
          return (
            <div
              key={edge}
              role="slider"
              aria-label={isStart ? 'Trim start' : 'Trim end'}
              title="Left and Right move one source frame. Hold Shift to move one second."
              hidden={pct < -1e-7 || pct > 100 + 1e-7}
              aria-valuemin={isStart ? 0 : Math.min(durationSec, trim.startSec + 0.5)}
              aria-valuemax={isStart ? Math.max(0, trim.endSec - 0.5) : durationSec}
              aria-valuenow={val}
              aria-valuetext={trimTime(val)}
              tabIndex={0}
              onKeyDown={(e) => handleTrimKeyDown(e, edge)}
              onPointerDown={(e) => startDrag(e, edge)}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              style={{
                left: `${pct}%`,
                marginLeft: narrow ? (isStart ? -24 : 0) : undefined,
                justifyContent: narrow ? (isStart ? 'flex-end' : 'flex-start') : undefined
              }}
              className="absolute inset-y-0 z-20 -ml-3 flex w-6 cursor-ew-resize items-center justify-center"
            >
              <div className={cn('flex h-full w-2.5 items-center justify-center bg-[var(--accent)]', isStart ? 'rounded-l' : 'rounded-r')}>
                <div className="h-4 w-0.5 rounded bg-white/90" />
              </div>
            </div>
          )
        })}

        {/* Playhead */}
        <div
          ref={playheadRef}
          hidden={initialPlayheadPct < 0 || initialPlayheadPct > 100}
          style={{ left: `${initialPlayheadPct}%` }}
          className="pointer-events-none absolute inset-y-0 z-30 w-0.5 bg-[var(--text-primary)]"
        />
      </div>
    </footer>
  )
})
