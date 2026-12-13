import { useState } from 'react'
import { Slider } from '@base-ui/react/slider'

export interface HairlineSliderProps {
  label: string
  ariaLabel?: string
  value: number
  min: number
  max: number
  step: number
  fineStep?: number
  display: string
  defaultValue: number
  onChange: (val: number) => void
  onCommit?: (val: number) => void
}

export function HairlineSlider({
  label,
  ariaLabel,
  value,
  min,
  max,
  step,
  fineStep,
  display,
  defaultValue,
  onChange,
  onCommit
}: HairlineSliderProps) {
  const [fineMode, setFineMode] = useState(false)

  return (
    <div
      className="flex min-w-0 flex-col gap-1 py-1"
      onPointerDown={(e) => setFineMode(e.shiftKey)}
      onPointerUp={() => setFineMode(false)}
    >
      <div className="flex min-w-0 items-center justify-between gap-2 text-[12px]">
        <span title={label} className="min-w-0 truncate text-[var(--text-secondary)]">
          {label}
        </span>
        <span className="shrink-0 font-mono tabular-nums text-[var(--text-primary)]">{display}</span>
      </div>
      <Slider.Root
        value={value}
        min={min}
        max={max}
        step={fineMode && fineStep ? fineStep : step}
        onValueChange={(v) => onChange(Array.isArray(v) ? v[0] : v)}
        onValueCommitted={(v) => onCommit?.(Array.isArray(v) ? v[0] : v)}
      >
        <Slider.Control
          onDoubleClick={() => {
            onChange(defaultValue)
            onCommit?.(defaultValue)
          }}
          className="flex h-6 w-full cursor-pointer items-center"
        >
          <Slider.Track className="relative h-1 w-full rounded-full bg-[var(--surface-raised)]">
            <Slider.Indicator className="h-full rounded-full bg-[var(--accent)]" />
            <Slider.Thumb aria-label={ariaLabel ?? label} aria-valuetext={display} className="size-3 rounded-full border border-[var(--border-strong)] bg-[var(--text-primary)]" />
          </Slider.Track>
        </Slider.Control>
      </Slider.Root>
    </div>
  )
}
