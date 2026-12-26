import type { ReactNode, RefObject } from 'react'
import { X } from 'lucide-react'
import type { JobProgress } from '@shared/types'
import { cn } from '@renderer/lib/cn'
import { clampPercent } from '@renderer/lib/editorKeys'

/** The one main action of a popup or panel. Add size and shape where it is used. */
export const primaryButton =
  'pressable bg-[var(--accent)] font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)] disabled:opacity-45'

/** An action that looks like text */
export const textLink = 'text-[var(--accent)] hover:underline'

export function optionPill(active: boolean, extra?: string): string {
  return cn(
    active
      ? 'border-[var(--accent)] bg-[var(--surface-raised)] text-[var(--text-primary)]'
      : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)]',
    extra
  )
}

/** Underlined tabs that switch a whole side panel */
export const panelTabs = 'grid h-8 shrink-0 border-b border-[var(--border-hairline)]'

export const panelTab = cn(
  '-mb-px flex flex-col items-center justify-center gap-px whitespace-nowrap border-b-2 border-transparent text-[12px] font-medium leading-none',
  'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
  'aria-selected:border-[var(--accent)] aria-selected:text-[var(--text-primary)]'
)

export function DismissButton({
  label,
  onClick,
  className
}: {
  label: string
  onClick: () => void
  className?: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn(
        'inline-flex size-6 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]',
        className
      )}
    >
      <X className="size-3.5" strokeWidth={1.5} />
    </button>
  )
}

export function JobProgressBar({
  progress,
  onCancel,
  cancelLabel = 'Cancel',
  etaSuffix,
  stageClassName = 'text-[var(--text-primary)]',
  pctClassName = 'text-[var(--text-secondary)]',
  trackClassName = 'mt-2 h-1.5 bg-[var(--surface-base)]',
  cancelWrapClassName = 'mt-2 flex justify-end',
  cancelButtonClassName = 'text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)]',
  minBarPercent = 4,
  middle,
  extraCancelAction
}: {
  progress: JobProgress
  onCancel: (jobId: string) => void
  cancelLabel?: string
  etaSuffix?: string
  stageClassName?: string
  pctClassName?: string
  trackClassName?: string
  cancelWrapClassName?: string | null
  cancelButtonClassName?: string
  minBarPercent?: number
  middle?: ReactNode
  extraCancelAction?: ReactNode
}) {
  const pct = clampPercent(progress.percent)
  const barWidth = Math.max(minBarPercent, Math.min(100, progress.percent))
  const eta = etaSuffix && progress.etaSec !== null && progress.etaSec > 0 ? ` (${progress.etaSec}${etaSuffix})` : ''
  const cancelBtn = (
    <button type="button" onClick={() => onCancel(progress.jobId)} className={cancelButtonClassName}>
      {cancelLabel}
    </button>
  )
  return (
    <>
      <div className="flex min-w-0 items-center justify-between gap-2 text-[12px]">
        <span className={cn('min-w-0 truncate', stageClassName)}>{progress.stage}</span>
        <span className={cn('shrink-0 tabular-nums', pctClassName)}>
          {pct}%{eta}
        </span>
      </div>
      <div className={cn('w-full overflow-hidden rounded-full', trackClassName)}>
        <div className="h-full bg-[var(--accent)]" style={{ width: `${barWidth}%` }} />
      </div>
      {middle}
      {cancelWrapClassName === null ? cancelBtn : <div className={cancelWrapClassName}>{extraCancelAction}{cancelBtn}</div>}
    </>
  )
}

export function ChoiceToast({
  title,
  description,
  role,
  ariaLabel,
  dismissLabel,
  onDismiss,
  primaryAction,
  secondaryAction
}: {
  title: ReactNode
  description: ReactNode
  role?: string
  ariaLabel?: string
  dismissLabel: string
  onDismiss: () => void
  primaryAction?: { label: string; onClick: () => void; className?: string }
  secondaryAction?: { label: string; onClick: () => void; ref?: RefObject<HTMLButtonElement | null> }
}) {
  return (
    <div role={role} aria-label={ariaLabel}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-[var(--text-primary)]">{title}</div>
          <p className="mt-0.5 text-pretty text-[12px] tabular-nums text-[var(--text-secondary)]">
            {description}
          </p>
        </div>
        <DismissButton label={dismissLabel} onClick={onDismiss} />
      </div>
      {(primaryAction || secondaryAction) && (
        <div className="mt-3 flex items-center gap-1.5">
          {primaryAction && (
            <button
              type="button"
              onClick={primaryAction.onClick}
              className={cn(
                primaryButton, 'inline-flex h-7 flex-1 items-center justify-center rounded px-2 text-[12px]',
                primaryAction.className
              )}
            >
              {primaryAction.label}
            </button>
          )}
          {secondaryAction && (
            <button
              ref={secondaryAction.ref}
              type="button"
              onClick={secondaryAction.onClick}
              className="pressable inline-flex h-7 flex-1 items-center justify-center rounded border border-[var(--border-hairline)] bg-transparent px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              {secondaryAction.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
