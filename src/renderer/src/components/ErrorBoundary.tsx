import { Component, type ErrorInfo, type ReactNode, type RefObject } from 'react'
import { draftRecovery, type DraftStatus } from '../lib/mediaErrors'
import { AlertTriangle, FileText, RotateCcw } from 'lucide-react'

interface ErrorBoundaryProps {
  children: ReactNode
  recovery: RefObject<DraftStatus>
}

interface ErrorBoundaryState {
  error: Error | null
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const stack = [error.stack, info.componentStack].filter(Boolean).join('\n')
    window.clip2short?.logError('renderer:ErrorBoundary', error.message, stack).catch(() => {})
  }

  render(): ReactNode {
    if (!this.state.error) {
      return this.props.children
    }

    return (
      <div className="flex h-dvh w-full flex-col items-center justify-center bg-[var(--surface-backdrop)] p-6 text-[var(--text-primary)]">
        <div className="w-full max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--surface-base)] p-6">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-[var(--warning)]/40 bg-[var(--warning)]/10">
              <AlertTriangle className="size-4 text-[var(--warning)]" strokeWidth={1.5} />
            </div>
            <div>
              <h1 className="text-[15px] font-semibold text-[var(--text-primary)]">
                Clip2Short hit an unexpected error
              </h1>
              <p className="text-[12px] text-[var(--text-secondary)]">
                {draftRecovery(this.props.recovery.current)}
              </p>
            </div>
          </div>

          <div className="mt-4 max-h-28 overflow-auto rounded-md border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] px-3 py-2 font-mono text-[12px] text-[var(--text-secondary)] [overflow-wrap:anywhere]">
            {this.state.error.message || 'Unknown rendering error'}
          </div>

          <div className="mt-4 flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="pressable inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] px-3 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              <RotateCcw className="size-3.5" strokeWidth={1.5} />
              <span>Reload app</span>
            </button>
            <button
              type="button"
              onClick={() => {
                window.clip2short?.openErrorLog().catch(() => {})
              }}
              className="pressable inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-transparent px-3 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)]"
            >
              <FileText className="size-3.5" strokeWidth={1.5} />
              <span>Open error log</span>
            </button>
          </div>
        </div>
      </div>
    )
  }
}
