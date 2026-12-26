import type { ReactNode, RefObject } from 'react'
import { TriangleAlert, X } from 'lucide-react'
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

/** The heading of a group of settings */
export const sectionHeading = 'text-[13px] font-semibold text-[var(--text-primary)]'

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

/** The one look for problems, wherever they appear. The background is solid so it also works on top of video. */
export function Notice({ title, children, actions, onDismiss, dismissLabel = 'Dismiss', role = 'alert', className }: {
  title?: ReactNode
  children?: ReactNode
  actions?: ReactNode
  onDismiss?: () => void
  dismissLabel?: string
  role?: 'alert' | 'status'
  className?: string
}) {
  return (
    <div role={role} className={cn(
      'flex shrink-0 items-start gap-2 rounded-md border border-[var(--warning)]/40 bg-[color-mix(in_oklab,var(--warning)_10%,var(--surface-base))] px-3 py-2 text-left text-[12px] text-[var(--text-primary)]',
      className
    )}>
      <TriangleAlert aria-hidden="true" className="mt-px size-4 shrink-0 text-[var(--warning)]" strokeWidth={1.5} />
      <div className="min-w-0 flex-1">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className="max-h-28 overflow-y-auto text-pretty [overflow-wrap:anywhere]">{children}</div>}
        {actions && <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">{actions}</div>}
      </div>
      {onDismiss && <DismissButton label={dismissLabel} onClick={onDismiss} className="-mr-1 -mt-0.5" />}
    </div>
  )
}

/** Covers the window below the title bar while a file is dragged over it */
export function DropOverlay({ replaces }: { replaces?: string }) {
  return (
    <div className="pointer-events-none fixed inset-0 top-[40px] z-50 bg-[var(--surface-backdrop)]/85 p-3">
      <div className="flex size-full flex-col items-center justify-center rounded-xl border-2 border-[var(--accent)] p-6 text-center">
        <p className="text-[26px] font-semibold leading-tight text-[var(--text-primary)]">Drop to open</p>
        <p className="mt-2 max-w-full text-[14px] text-[var(--text-secondary)] [overflow-wrap:anywhere]">
          {replaces ? `Replaces ${replaces}` : 'Clip2Short opens one recording at a time'}
        </p>
      </div>
    </div>
  )
}

/** A setting that is on or off */
export function SwitchRow({ label, title, checked, onChange, className }: {
  label: string
  title?: string
  checked: boolean
  onChange: (checked: boolean) => void
  className?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      title={title}
      onClick={() => onChange(!checked)}
      className={cn('flex min-h-7 w-full items-center justify-between gap-2 rounded text-left text-[12px] text-[var(--text-secondary)]', className)}
    >
      {label}
      <span
        aria-hidden="true"
        className={cn(
          'inline-flex h-4 w-7 shrink-0 items-center rounded-full border p-0.5 motion-safe:transition-colors',
          checked ? 'border-[var(--accent)] bg-[var(--accent)]' : 'border-[var(--border-strong)] bg-[var(--surface-raised)]'
        )}
      >
        <span
          className={cn(
            'size-2.5 rounded-full motion-safe:transition-transform',
            checked ? 'translate-x-3 bg-[var(--accent-foreground)]' : 'translate-x-0 bg-[var(--text-primary)]'
          )}
        />
      </span>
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
