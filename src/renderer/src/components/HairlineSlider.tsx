import { useState, type Ref, type ReactNode } from 'react'
import { Slider } from '@base-ui/react/slider'

interface SliderInputProps {
  label: string
  inputRef?: Ref<HTMLInputElement>
  value: number
  min: number
  max: number
  step: number
  fineStep?: number
  warnBelow?: number
  display: string
  defaultValue: number | (() => void)
  onChange: (val: number) => void
  onCommit?: (val: number) => void
}

export function HairlineSlider({ label, ariaLabel, action, ...props }: SliderInputProps & { ariaLabel?: string; action?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 py-1">
      <div className="flex min-w-0 items-center justify-between gap-2 text-[12px]">
        <span title={label} className="min-w-0 truncate text-[var(--text-secondary)]">
          {label}
        </span>
        {action}
        <span className="shrink-0 font-mono tabular-nums text-[var(--text-primary)]">{props.display}</span>
      </div>
      <SliderInput {...props} label={ariaLabel ?? label} />
    </div>
  )
}

export function SliderInput({
  label,
  inputRef,
  value,
  min,
  max,
  step,
  fineStep,
  warnBelow,
  display,
  defaultValue,
  onChange,
  onCommit
}: SliderInputProps) {
  const [fineMode, setFineMode] = useState(false)

  return (
    <Slider.Root
      value={value}
      min={min}
      max={max}
      step={fineMode && fineStep ? fineStep : step}
      onPointerDown={(e) => setFineMode(e.shiftKey)}
      onPointerUp={() => setFineMode(false)}
      onPointerCancel={() => setFineMode(false)}
      onValueChange={onChange}
      onValueCommitted={onCommit}
    >
      <Slider.Control
        onDoubleClick={() => {
          if (typeof defaultValue === 'function') return defaultValue()
          onChange(defaultValue)
          onCommit?.(defaultValue)
        }}
        className={`flex h-6 w-full cursor-pointer items-center${warnBelow === undefined ? '' : ' px-2'}`}
      >
        <Slider.Track className="relative h-1 w-full rounded-full bg-[var(--surface-raised)]">
          <Slider.Indicator className="h-full rounded-full bg-[var(--accent)]" />
          {warnBelow !== undefined && (
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute inset-y-0 left-0 rounded-l-full ${value < warnBelow ? 'bg-[var(--warning)]' : 'bg-[color-mix(in_srgb,var(--warning)_65%,var(--surface-raised))]'}`}
              style={{ width: `${100 * (warnBelow - step / 2 - min) / (max - min)}%` }}
            />
          )}
          <Slider.Thumb
            inputRef={inputRef}
            aria-label={label}
            aria-valuetext={display}
            className="size-3 rounded-full border border-[var(--border-strong)] bg-[var(--text-primary)] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-[var(--accent)]"
          />
        </Slider.Track>
      </Slider.Control>
    </Slider.Root>
  )
}
