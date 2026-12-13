import { outputDuration } from '@shared/pauses'
import { memo, useEffect, useRef } from 'react'
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import type { TrimRange } from '@shared/types'
import {
  SHORT_MAX_DURATION_SEC,
  clampTrimRange,
  lastSeconds,
  formatCompactDuration,
  formatTimecode
} from '@shared/timecode'
import { cn } from '@renderer/lib/cn'
import type { PlaybackClock } from '@renderer/lib/playbackClock'

interface TrimBarProps {
  pauseControls: React.ReactNode
  durationSec: number
  playbackClock: PlaybackClock
  videoEl: HTMLVideoElement | null
  isPlaying: boolean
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

export const TrimBar = memo(function TrimBar({
  pauseControls,
  durationSec,
  playbackClock,
  videoEl,
  isPlaying,
  trim,
  waveform,
  onTogglePlay,
  onSeek,
  onScrubStart,
  onScrubEnd,
  onStepFrame,
  onTrimLiveChange,
  onTrimCommit
}: TrimBarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const playheadRef = useRef<HTMLDivElement | null>(null)
  const timecodeRef = useRef<HTMLSpanElement | null>(null)
  const lastTimecodeTextRef = useRef<string>('')
  const dragRef = useRef<{ mode: 'scrub' | 'start' | 'end'; startX: number; moved: boolean } | null>(
    null
  )
  const pendingSeekRef = useRef<number | null>(null)
  const seekRafRef = useRef<number | null>(null)
  const latestTrimRef = useRef(trim)
  latestTrimRef.current = trim

  const safeDur = Math.max(0.1, durationSec)

  // Draw waveform peaks on one canvas instead of 240 DOM bars
  useEffect(() => {
    const canvas = waveCanvasRef.current
    if (!canvas) return
    const drawWaveform = () => {
      const rect = canvas.getBoundingClientRect()
      const cssW = Math.max(1, rect.width)
      const cssH = Math.max(1, rect.height)
      const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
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

      const count = waveform.length
      if (count > 0) {
        const computedColor =
          getComputedStyle(canvas).getPropertyValue('--text-muted').trim() || '#80848e'
        ctx.fillStyle = computedColor
        ctx.globalAlpha = 0.45
        const gap = count > 1 ? 2 : 0
        const barW = Math.max(1, (cssW - gap * (count - 1)) / count)
        const radius = barW / 2
        ctx.beginPath()
        for (let i = 0; i < count; i++) {
          const peak = waveform[i]
          const hPct = Math.max(0.1, Math.min(0.82, peak * 0.82))
          const barH = Math.max(2, cssH * hPct)
          const x = i * (barW + gap)
          const y = (cssH - barH) / 2
          if (barW >= 1.5 && typeof ctx.roundRect === 'function') {
            ctx.roundRect(x, y, barW, barH, radius)
          } else {
            ctx.rect(x, y, barW, barH)
          }
        }
        ctx.fill()
      }
      ctx.restore()
    }

    drawWaveform()
    const observer = new ResizeObserver(drawWaveform)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [waveform])

  // Drive playhead position and timecode directly in DOM without re-rendering React
  useEffect(() => {
    const applyTime = (sec: number) => {
      const clamped = Math.max(0, Math.min(safeDur, Number.isFinite(sec) ? sec : 0))
      const pct = (clamped / safeDur) * 100
      if (playheadRef.current) {
        playheadRef.current.style.left = `${pct}%`
      }
      const formatted = formatTimecode(clamped)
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
        if (!videoEl.paused && Number.isFinite(videoEl.currentTime)) {
          applyTime(videoEl.currentTime)
        }
        rafId = requestAnimationFrame(tick)
      }
      rafId = requestAnimationFrame(tick)
    }

    return () => {
      unsub()
      if (rafId !== null) cancelAnimationFrame(rafId)
    }
  }, [playbackClock, safeDur, isPlaying, videoEl])

  useEffect(() => {
    return () => {
      if (seekRafRef.current !== null) {
        cancelAnimationFrame(seekRafRef.current)
        seekRafRef.current = null
      }
    }
  }, [])

  const scheduleSeek = (sec: number) => {
    pendingSeekRef.current = sec
    if (seekRafRef.current !== null) return
    seekRafRef.current = requestAnimationFrame(() => {
      seekRafRef.current = null
      if (pendingSeekRef.current !== null) {
        const target = pendingSeekRef.current
        pendingSeekRef.current = null
        onSeek(target)
      }
    })
  }

  const flushPendingSeek = () => {
    if (seekRafRef.current !== null) {
      cancelAnimationFrame(seekRafRef.current)
      seekRafRef.current = null
    }
    if (pendingSeekRef.current !== null) {
      const target = pendingSeekRef.current
      pendingSeekRef.current = null
      onSeek(target)
    }
  }

  const clipLength = Math.max(0, outputDuration(trim))
  const overShortLimit = clipLength > SHORT_MAX_DURATION_SEC + 0.05

  const clientXToSec = (clientX: number): number => {
    const el = trackRef.current
    if (!el) return 0
    const rect = el.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)))
    return ratio * safeDur
  }

  const startDrag = (e: React.PointerEvent, mode: 'scrub' | 'start' | 'end') => {
    e.preventDefault()
    e.stopPropagation()
    if (document.activeElement instanceof HTMLElement && document.activeElement !== e.currentTarget) {
      document.activeElement.blur()
    }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    dragRef.current = { mode, startX: e.clientX, moved: mode === 'scrub' }
    onScrubStart?.()
    if (mode === 'scrub') {
      onSeek(clientXToSec(e.clientX))
    }
  }

  const applyTrimMove = (clientX: number, mode: 'start' | 'end') => {
    const sec = clientXToSec(clientX)
    const cur = latestTrimRef.current
    const next =
      mode === 'start'
        ? clampTrimRange(sec, cur.endSec, safeDur)
        : clampTrimRange(cur.startSec, sec, safeDur)
    onTrimLiveChange(next)
    scheduleSeek(mode === 'start' ? next.startSec : next.endSec)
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
    applyTrimMove(e.clientX, drag.mode)
  }

  const handlePointerUp = (e: React.PointerEvent) => {
    e.stopPropagation()
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    flushPendingSeek()
    if ((drag.mode === 'start' || drag.mode === 'end') && drag.moved) {
      onTrimCommit(latestTrimRef.current)
    }
    onScrubEnd?.()
  }

  const handleTrimKeyDown = (e: React.KeyboardEvent, which: 'start' | 'end') => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    e.stopPropagation()
    const delta = (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 1 : 0.1)
    const cur = latestTrimRef.current
    const next =
      which === 'start'
        ? clampTrimRange(cur.startSec + delta, cur.endSec, safeDur)
        : clampTrimRange(cur.startSec, cur.endSec + delta, safeDur)
    onTrimCommit(next)
    onSeek(which === 'start' ? next.startSec : next.endSec)
  }

  const startPct = (trim.startSec / safeDur) * 100
  const endPct = (trim.endSec / safeDur) * 100
  const initialPlayheadPct = Math.max(0, Math.min(100, (playbackClock.get() / safeDur) * 100))

  return (
    <footer className="flex h-28 shrink-0 flex-col justify-between border-t border-[var(--border-hairline)] bg-[var(--surface-base)] px-4 py-2.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Previous frame"
            onClick={() => onStepFrame(-1)}
            className="pressable inline-flex size-7 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <SkipBack className="size-3.5" strokeWidth={1.5} />
          </button>

          <button
            type="button"
            aria-label={isPlaying ? 'Pause' : 'Play'}
            onClick={onTogglePlay}
            className="pressable inline-flex size-7 items-center justify-center rounded bg-[var(--surface-raised)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            {isPlaying ? (
              <Pause className="size-3.5" strokeWidth={1.75} />
            ) : (
              <Play className="size-3.5" strokeWidth={1.75} />
            )}
          </button>

          <button
            type="button"
            aria-label="Next frame"
            onClick={() => onStepFrame(1)}
            className="pressable inline-flex size-7 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <SkipForward className="size-3.5" strokeWidth={1.5} />
          </button>

          <span ref={timecodeRef} className="ml-2 font-mono text-[12px] tabular-nums text-[var(--text-primary)]">
            {formatTimecode(playbackClock.get())}
          </span>
          <span className="font-mono text-[12px] tabular-nums text-[var(--text-muted)]">
            / {formatTimecode(durationSec)}
          </span>

        </div>

        <div className="flex items-center gap-4 text-[12px]">
          {pauseControls}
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
                    onSeek(range.startSec)
                  }}
                >
                  {seconds}s
                </button>
              )
            })}
          </div>
          <span className="text-[var(--text-muted)]">
            Press{' '}
            <kbd className="rounded border border-[var(--border-strong)] px-1 py-0.5 text-[12px] text-[var(--text-secondary)]">
              I
            </kbd>{' '}
            /{' '}
            <kbd className="rounded border border-[var(--border-strong)] px-1 py-0.5 text-[12px] text-[var(--text-secondary)]">
              O
            </kbd>{' '}
            to trim
          </span>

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
            {formatCompactDuration(clipLength)} / {formatCompactDuration(SHORT_MAX_DURATION_SEC)} Short
          </div>
        </div>
      </div>

      {/* Outer track wrapper has NO overflow-hidden so edge trim handles stay full-width */}
      <div
        ref={trackRef}
        onPointerDown={(e) => startDrag(e, 'scrub')}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative mt-2 h-12 w-full cursor-pointer"
      >
        {/* Clipped waveform + dim scrim */}
        <div className="relative flex h-full w-full items-center overflow-hidden rounded-md border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] px-1">
          <canvas
            ref={waveCanvasRef}
            aria-hidden="true"
            className="pointer-events-none block h-full w-full"
          />

          {trim.pauses?.cuts.map((cut) => (
            <div
              key={cut.startSec}
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 border-x border-[var(--border-strong)] bg-black/80"
              style={{ left: `${cut.startSec / safeDur * 100}%`, width: `${(cut.endSec - cut.startSec) / safeDur * 100}%` }}
            />
          ))}
          <div
            style={{ width: `${startPct}%` }}
            className="pointer-events-none absolute inset-y-0 left-0 bg-black/55"
          />
          <div
            style={{ width: `${100 - endPct}%` }}
            className="pointer-events-none absolute inset-y-0 right-0 bg-black/55"
          />

          <div
            style={{ left: `${startPct}%`, width: `${Math.max(0.5, endPct - startPct)}%` }}
            className="pointer-events-none absolute inset-y-0 border-y-2 border-[var(--accent)]"
          />
        </div>

        {/* In handle: generous 24px hit area around crisp 10px visual grip */}
        <div
          role="slider"
          aria-label="Trim start"
          aria-valuemin={0}
          aria-valuemax={durationSec}
          aria-valuenow={trim.startSec}
          tabIndex={0}
          onKeyDown={(e) => handleTrimKeyDown(e, 'start')}
          onPointerDown={(e) => startDrag(e, 'start')}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{ left: `${startPct}%` }}
          className="absolute inset-y-0 z-20 -ml-3 flex w-6 cursor-ew-resize items-center justify-center"
        >
          <div className="flex h-full w-2.5 items-center justify-center rounded-l bg-[var(--accent)]">
            <div className="h-4 w-0.5 rounded bg-white/90" />
          </div>
        </div>

        {/* Out handle */}
        <div
          role="slider"
          aria-label="Trim end"
          aria-valuemin={0}
          aria-valuemax={durationSec}
          aria-valuenow={trim.endSec}
          tabIndex={0}
          onKeyDown={(e) => handleTrimKeyDown(e, 'end')}
          onPointerDown={(e) => startDrag(e, 'end')}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{ left: `${endPct}%` }}
          className="absolute inset-y-0 z-20 -ml-3 flex w-6 cursor-ew-resize items-center justify-center"
        >
          <div className="flex h-full w-2.5 items-center justify-center rounded-r bg-[var(--accent)]">
            <div className="h-4 w-0.5 rounded bg-white/90" />
          </div>
        </div>

        {/* Playhead */}
        <div
          ref={playheadRef}
          style={{ left: `${initialPlayheadPct}%` }}
          className="pointer-events-none absolute inset-y-0 z-30 w-0.5 bg-[var(--text-primary)]"
        />
      </div>
    </footer>
  )
})
