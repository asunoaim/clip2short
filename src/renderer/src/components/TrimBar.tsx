import { memo, useEffect, useRef, useState } from 'react'
import { Pause, Play, Square, SkipBack, SkipForward, FoldHorizontal, UnfoldHorizontal, Volume1, Volume2, VolumeX, ZoomIn, ZoomOut } from 'lucide-react'
import type { SpeechRange, TrimRange } from '@shared/types'
import { clamp } from '@shared/layout'
import { outputDuration } from '@shared/pauses'
import { SHORT_MAX_DURATION_SEC } from '@shared/timecode'
import { compactTime, timelineLength, moveEdge, position, rulerTicks, stepFrame, timelineView, trimTime, visiblePeaks, zoomAt, type Edge } from '@shared/timeline'
import { cn } from '@renderer/lib/cn'
import { blurActive } from '@renderer/lib/editorKeys'
import type { PlaybackClock } from '@renderer/lib/playbackClock'
import { HoverFrame } from './HoverFrame'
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
  proxyPath: string
  /** Empty until the preview is ready */
  proxyUrl: string
  sourceAspect: number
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

/** How far the trim brackets reach outside the selected time */
const BRACKET_REACH = 14

const stepBtnClass =
  'pressable inline-flex size-7 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
const toolBtnClass =
  'inline-flex h-7 min-w-7 items-center justify-center rounded px-1.5 hover:bg-[var(--surface-hover)] disabled:opacity-40'

function PreviewVolume({ volume, onChange, onToggleMute }: PreviewVolumeProps) {
  const Icon = volume === 0 ? VolumeX : volume <= 50 ? Volume1 : Volume2
  const action = volume === 0 ? 'Unmute preview' : 'Mute preview'
  const display = `${volume}%`

  return (
    <div className="ml-2 flex items-center gap-2 text-[var(--text-secondary)]">
      <button
        type="button"
        aria-label={action}
        title={action + '. Export volume stays the same.'}
        className={toolBtnClass}
        onClick={onToggleMute}
      >
        <Icon aria-hidden="true" className="size-4" strokeWidth={1.5} />
      </button>
      <div className="mr-1.5 w-20 xl:w-24" title={`Preview volume ${display}. Export volume stays the same. Double-click to reset to 100%.`}>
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
    </div>
  )
}

export const TrimBar = memo(function TrimBar({
  fps, previewFps, proxyPath, proxyUrl, sourceAspect, pauseControls, durationSec, playbackClock, videoEl,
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
  const ratesDiffer = previewFps && Math.round(previewFps) !== Math.round(fps)
  const rateHint = ratesDiffer
    ? `Source ${Math.round(fps)} fps · Preview ${Math.round(previewFps)} fps. Exports use the original recording.`
    : undefined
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
        ctx.fillStyle = getComputedStyle(canvas).getPropertyValue('--accent').trim() || '#a5d3ea'
        ctx.globalAlpha = 0.7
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
      const formatted = isPlaying ? compactTime(clamped) : trimTime(clamped)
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
  const overShortLimit = Math.round(clipLength * 1000) > SHORT_MAX_DURATION_SEC * 1000
  const lastThreeMinutes = durationSec > SHORT_MAX_DURATION_SEC && trim.endSec === durationSec &&
    Math.abs(trim.startSec - (durationSec - SHORT_MAX_DURATION_SEC)) < 0.001
  const [showInitialTrim, setShowInitialTrim] = useState(lastThreeMinutes)
  if (showInitialTrim && !lastThreeMinutes) setShowInitialTrim(false)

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
  const startShown = startPct >= -1e-7 && startPct <= 100 + 1e-7
  const endShown = endPct >= -1e-7 && endPct <= 100 + 1e-7
  // On a very short selection the hit areas move fully outside, so they never cover each other.
  const inset = ((endPct - startPct) * width) / 100 < 24 ? 6 : 0
  const initialPlayheadPct = percent(playbackClock.get())
  const zoomedOut = view.span >= safeDur
  const selectionView = timelineView(safeDur, trim.startSec, trim.endSec - trim.startSec)
  const onSelection = Math.abs(view.start - selectionView.start) < 0.001 && Math.abs(view.span - selectionView.span) < 0.001
  const fitLabel = onSelection ? 'Show full clip' : 'Zoom to selection'
  const FitIcon = onSelection ? FoldHorizontal : UnfoldHorizontal
  const zoom = (factor: number) => {
    const ratio = position(view, playbackClock.get())
    setView(zoomAt(view, safeDur, ratio >= 0 && ratio <= 1 ? ratio : 0.5, factor))
  }

  return (
    <footer className="relative flex shrink-0 flex-col gap-1 border-t border-[var(--border-hairline)] bg-[var(--surface-base)] px-4 pb-3 pt-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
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

          <span ref={timecodeRef} title={rateHint} style={{ minWidth: `${trimTime(durationSec).length}ch` }} className="ml-2 text-right font-mono text-[13px] tabular-nums text-[var(--text-primary)]">
            {isPlaying ? compactTime(playbackClock.get()) : trimTime(playbackClock.get())}
          </span>
          <span className="font-mono text-[12px] tabular-nums text-[var(--text-muted)]">
            / {compactTime(durationSec)}
          </span>
          {previewVolume && <PreviewVolume {...previewVolume} />}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--text-secondary)]">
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
          <span className={cn('tabular-nums', overShortLimit && 'text-[var(--warning)]')}>
            Length <strong className={cn('font-medium', !overShortLimit && 'text-[var(--text-primary)]')}>{timelineLength(clipLength)}</strong>
            {!!trim.pauses?.cuts.length && ' after cuts'}
            {overShortLimit && ' · Over 3 min'}
            {showInitialTrim && ' · Last 3 minutes selected'}
          </span>
        </div>

        <div className="ml-auto flex items-center gap-1 text-[12px] text-[var(--text-secondary)]">
          <div className="mr-1 flex items-center gap-2 text-[var(--text-primary)]">
            {pauseControls(setSuggestions)}
          </div>
          <button type="button" className={toolBtnClass} aria-label="Zoom out" title="Zoom out"
            disabled={zoomedOut} onClick={() => zoom(2)}>
            <ZoomOut className="size-4" strokeWidth={1.5} />
          </button>
          <button type="button" className={toolBtnClass} aria-label="Zoom in" title="Zoom in"
            disabled={view.span <= 0.5} onClick={() => zoom(0.5)}>
            <ZoomIn className="size-4" strokeWidth={1.5} />
          </button>
          <button type="button" className={toolBtnClass} aria-label={fitLabel} title={fitLabel}
            disabled={onSelection && zoomedOut}
            onClick={() => setView(onSelection ? timelineView(safeDur, 0, safeDur) : selectionView)}>
            <FitIcon className="size-4" strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {/* The side margin leaves room for the trim brackets, which sit just outside the time they keep. */}
      <div
        ref={trackRef}
        onPointerDown={(e) => startDrag(e, 'scrub')}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative mx-3.5 mt-5 h-11 cursor-pointer"
      >
        <div aria-hidden="true" className="absolute -top-5 h-5 w-full overflow-hidden font-mono text-[12px] tabular-nums text-[var(--text-secondary)]">
          {ticks.map((time) => (
            <span key={time} style={{ left: `${percent(time)}%` }}
              className="absolute bottom-0 whitespace-nowrap border-l border-[var(--border-strong)] pl-1">
              {width * (1 - position(view, time)) >= 94 && (fractions ? trimTime(time) : trimTime(time).split('.')[0])}
            </span>
          ))}
        </div>
        <div className="relative flex h-full w-full items-center overflow-hidden">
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
                  : 'border-[var(--accent)] bg-[repeating-linear-gradient(135deg,#090b0dee_0_4px,color-mix(in_oklab,var(--accent)_32%,#090b0d)_4px_7px)]'
              )}
              style={{ left: `${percent(cut.startSec)}%`, width: `${((cut.endSec - cut.startSec) / view.span) * 100}%` }}
            />
          ))}
          <div style={{ width: `${visible(startPct)}%` }} className="pointer-events-none absolute inset-y-0 left-0 bg-[var(--surface-base)]/70" />
          <div style={{ width: `${100 - visible(endPct)}%` }} className="pointer-events-none absolute inset-y-0 right-0 bg-[var(--surface-base)]/70" />
        </div>
        {endPct > 0 && startPct < 100 && (
          <div
            aria-hidden="true"
            style={{
              left: startShown ? `calc(${startPct}% - ${BRACKET_REACH}px)` : 0,
              right: endShown ? `calc(${100 - endPct}% - ${BRACKET_REACH}px)` : 0
            }}
            className={cn(
              'pointer-events-none absolute inset-y-0 bg-[var(--accent)]/11',
              startShown && 'rounded-l-[5.5px]', endShown && 'rounded-r-[5.5px]'
            )}
          />
        )}

        {/* Trim brackets. Their 24px hit areas reach further out than in, so clicks near the edge still scrub. */}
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
              hidden={!(isStart ? startShown : endShown)}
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
                marginLeft: isStart ? -18 - inset : inset - 6
              }}
              className="group absolute inset-y-0 z-20 w-6 cursor-ew-resize"
            >
              <div
                style={isStart ? { left: 18 + inset - BRACKET_REACH } : { right: 18 + inset - BRACKET_REACH }}
                className={cn(
                  'absolute inset-y-0 w-[8.5px] border-4 border-[var(--accent)] group-hover:border-[var(--accent-hover)]',
                  isStart ? 'rounded-l-[5.5px] border-r-0' : 'rounded-r-[5.5px] border-l-0'
                )}
              />
            </div>
          )
        })}

        {/* Playhead */}
        <div
          ref={playheadRef}
          hidden={initialPlayheadPct < 0 || initialPlayheadPct > 100}
          style={{ left: `${initialPlayheadPct}%` }}
          className="pointer-events-none absolute inset-y-0 z-30 -ml-px w-0.5 bg-[var(--text-primary)] before:absolute before:-left-1 before:-top-2 before:h-[9px] before:w-2.5 before:bg-[var(--text-primary)] before:[clip-path:polygon(0_0,100%_0,100%_45%,50%_100%,0_45%)]"
        />
        <HoverFrame trackRef={trackRef} proxyPath={proxyPath} proxyUrl={proxyUrl}
          durationSec={safeDur} aspect={sourceAspect} view={view} />
      </div>
      {!zoomedOut && (
        <input
          type="range"
          aria-label="Pan timeline"
          aria-valuetext={trimTime(view.start)}
          min={0}
          max={safeDur - view.span}
          step="any"
          value={view.start}
          className="timeline-pan absolute inset-x-[30px] bottom-0 h-3"
          style={{ '--pan-width': `${(view.span / safeDur) * 100}%` } as React.CSSProperties}
          title="Pan timeline or hold Shift and scroll over the waveform"
          onChange={(e) => setView(timelineView(safeDur, Number(e.target.value), view.span))}
        />
      )}
    </footer>
  )
})
