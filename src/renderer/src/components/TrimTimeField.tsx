import { useState } from 'react'
import { parseTrimTime, trimTime, type Edge } from '@shared/timeline'

export function TrimTimeField({ edge, seconds, onChange, onStep }: {
  edge: Edge
  seconds: number
  onChange: (sec: number) => void
  onStep: (frames: number) => void
}) {
  const [text, setText] = useState<string | null>(null)
  const invalid = text !== null && parseTrimTime(text) === null
  return (
    <label className="relative flex items-center gap-1.5">
      {edge === 'start' ? 'Start' : 'End'}
      <kbd className="rounded border border-[var(--border-strong)] px-1 text-[var(--text-secondary)]">
        {edge === 'start' ? 'I' : 'O'}
      </kbd>
      <input
        type="text"
        aria-label={`Trim ${edge} time`}
        aria-invalid={invalid}
        title="Enter seconds or h:mm:ss.sss. Up and Down move one frame."
        className="h-7 w-[110px] rounded border border-[var(--border-strong)] bg-[var(--surface-backdrop)] px-1 text-center font-mono tabular-nums text-[var(--text-primary)] aria-invalid:border-[var(--warning)]"
        value={text ?? trimTime(seconds)}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          const time = text === null ? null : parseTrimTime(text)
          if (time !== null && text !== trimTime(seconds)) onChange(time)
          setText(null)
        }}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Enter' && !invalid) event.currentTarget.blur()
          if (event.key === 'Escape') {
            setText(null)
            event.currentTarget.select()
          }
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault()
            setText(null)
            onStep(event.key === 'ArrowUp' ? 1 : -1)
          }
        }}
      />
      {invalid && (
        <span role="alert" className="absolute top-full left-0 z-30 mt-1 whitespace-nowrap rounded bg-[var(--surface-raised)] px-2 py-1 text-[var(--warning)]">
          Use seconds or h:mm:ss.sss
        </span>
      )}
    </label>
  )
}
