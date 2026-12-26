/**
 * What the editor tells the main process so closing the window can warn before work is lost.
 * Edits save automatically as a draft, so they only need protecting while a save runs or after one fails.
 */
export interface CloseGuardState {
  updateBlocked?: boolean
  /** The latest edit is still being written to the draft */
  isSaving: boolean
  /** A clip is open and has changes that are neither saved nor exported */
  hasUnexportedEdits: boolean
  /** An export is encoding right now (closing stops it and deletes the unfinished file) */
  isExporting: boolean
  /** Name of the open clip, for the confirmation text */
  fileName: string | null
}

export const IDLE_CLOSE_GUARD: CloseGuardState = {
  isSaving: false,
  hasUnexportedEdits: false,
  isExporting: false,
  fileName: null
}

export function sanitizeCloseGuardState(raw: unknown): CloseGuardState {
  if (!raw || typeof raw !== 'object') return IDLE_CLOSE_GUARD
  const data = raw as Record<string, unknown>
  const fileName =
    typeof data.fileName === 'string' && data.fileName.trim()
      ? data.fileName.trim().slice(0, 260)
      : null
  return {
    updateBlocked: data.updateBlocked === true,
    isSaving: data.isSaving === true,
    hasUnexportedEdits: data.hasUnexportedEdits === true,
    isExporting: data.isExporting === true,
    fileName
  }
}

export function isCloseGuardActive(state: CloseGuardState): boolean {
  return state.hasUnexportedEdits || state.isExporting || state.isSaving
}

interface CloseConfirmationCopy {
  message: string
  detail: string
  confirmLabel: string
  cancelLabel: string
}

export function getCloseConfirmationCopy(state: CloseGuardState): CloseConfirmationCopy {
  const quoted = state.fileName ? `“${state.fileName}”` : null
  if (state.isExporting) {
    const subject = quoted ?? 'Your Short'
    return {
      message: 'Stop the export and close Clip2Short?',
      detail: state.hasUnexportedEdits
        ? `${subject} is still exporting. If you close now, the export stops, the unfinished file is deleted, and your edits are lost.`
        : `${subject} is still exporting. If you close now, the export stops and the unfinished file is deleted.`,
      confirmLabel: 'Stop export and close',
      cancelLabel: 'Keep exporting'
    }
  }
  return {
    message: 'Close without exporting?',
    detail: `Your edits to ${quoted ?? 'this recording'} haven’t been exported yet. If you close now, they’re lost.`,
    confirmLabel: 'Discard edits and close',
    cancelLabel: 'Keep editing'
  }
}
