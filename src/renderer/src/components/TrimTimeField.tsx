import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { TrimRange } from '@shared/types'
import { compactTime, parseTrimTime, stepFrame, trimError, trimTime, type Edge } from '@shared/timeline'

export function TrimTimeField({ edge, seconds, onChange, trim, duration, fps }: {
  edge: Edge
  seconds: number
  onChange: (sec: number) => void
  trim: TrimRange
  duration: number
  fps: number
}) {
  const input = useRef<HTMLInputElement>(null)
  const [focused, setFocused] = useState(false)
  useLayoutEffect(() => {
    if (focused) input.current?.select()
  }, [focused])

  const [text, setText] = useState<string | null>(null)
  const cancel = useRef(false)
  const id = useId()
  const [notice, setNotice] = useState<string | null>(null)
  const time = text === null || text === trimTime(seconds) ? seconds : parseTrimTime(text)
  const error = text === null ? null : trimError(time, edge, trim, duration)
  const message = error ?? notice
  return (
    <label className="relative flex items-center gap-1.5">
      {edge === 'start' ? 'Start' : 'End'}
      <kbd className="rounded border border-[var(--border-strong)] px-1 text-[var(--text-secondary)]">
        {edge === 'start' ? 'I' : 'O'}
      </kbd>
      <input
        ref={input}
        type="text"
        data-trim-time=""
        aria-label={`Trim ${edge} time`}
        aria-invalid={!!error}
        aria-describedby={message ? id : undefined}
        title="Enter seconds or h:mm:ss.sss. Up and Down move one source frame. Esc cancels."
        className="h-7 w-[110px] rounded border border-[var(--border-strong)] bg-[var(--surface-backdrop)] px-1 text-center font-mono tabular-nums text-[var(--text-primary)] aria-invalid:border-[var(--warning)]"
        value={text ?? (focused ? trimTime(seconds) : compactTime(seconds))}
        onFocus={() => {
          cancel.current = false
          setNotice(null)
          setFocused(true)
        }}
        onChange={(event) => {
          setNotice(null)
          setText(event.target.value)
        }}
        onBlur={() => {
          setFocused(false)
          if (!cancel.current && text !== null && !error && time !== null && time !== seconds) onChange(time)
          setNotice(null)
          setText(null)
        }}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Enter' && !error) event.currentTarget.blur()
          if (event.key === 'Escape') {
            cancel.current = true
            event.currentTarget.blur()
          }
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault()
            if (error || time === null) return
            const next = stepFrame(time, event.key === 'ArrowUp' ? 1 : -1, fps)
            const reason = trimError(next, edge, trim, duration)
            setNotice(reason)
            if (reason) return
            setText(null)
            onChange(next)
          }
        }}
      />
      {message && (
        <span id={id} role="alert" className="absolute top-full left-0 z-30 mt-0.5 whitespace-nowrap rounded bg-[var(--surface-raised)] px-2 py-0.5 leading-4 text-[var(--warning)]">
          {message}
        </span>
      )}
    </label>
  )
}
