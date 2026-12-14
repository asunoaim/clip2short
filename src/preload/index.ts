import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { ClipSession } from '@shared/session'
import type {
  Clip2ShortApi,
  CloseGuardState,
  ExportRequest,
  FacecamDetectRequest,
  FacecamSearchResult,
  JobProgress,
  SavedPreset,
  SpeechRequest,
  TranscribeRequest,
  WhisperModelId
} from '@shared/types'

/**
 * ipcRenderer.invoke wraps main-process errors as
 * "Error invoking remote method 'engine:export-short': Error: <message>".
 * Strip that prefix so the UI shows only the plain-language message.
 */
function invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
  return ipcRenderer.invoke(channel, ...args).catch((err: unknown) => {
    const raw = err instanceof Error ? err.message : String(err)
    const clean = raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '')
    throw new Error(clean)
  }) as Promise<T>
}

const api: Clip2ShortApi = {
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  openRelease: (version) => invoke('app:open-release', version),
  checkForUpdates: () => invoke('app:check-updates'),
  installUpdate: (version) => invoke('app:install-update', version),
  onUpdateProgress: (cb) => {
    const handler = (_ev: Electron.IpcRendererEvent, percent: number) => cb(percent)
    ipcRenderer.on('app:update-progress', handler)
    return () => ipcRenderer.removeListener('app:update-progress', handler)
  },
  getCapabilities: () => invoke('engine:capabilities'),
  openFileDialog: () => invoke('dialog:open-clip'),
  planOutputs: (...args) => invoke('engine:plan-outputs', ...args),
  pickOutputFolder: (currentDir?: string) => invoke('dialog:pick-output-folder', currentDir),
  importClip: (filePath: string, jobId: string) => invoke('engine:import-clip', filePath, jobId),
  exportShort: (request: ExportRequest, jobId: string) =>
    invoke('engine:export-short', request, jobId),
  downloadWhisperModel: (modelId: WhisperModelId, jobId: string) =>
    invoke('engine:download-model', modelId, jobId),
  detectFacecam: (searchId: string, request: FacecamDetectRequest) =>
    invoke<FacecamSearchResult>('facecam:detect', searchId, request),
  cancelFacecam: (searchId: string) => invoke<void>('facecam:cancel', searchId),
  detectSpeech: (request: SpeechRequest, jobId: string) => invoke('engine:detect-speech', request, jobId),
  transcribeClip: (request: TranscribeRequest, jobId: string) =>
    invoke('engine:transcribe-clip', request, jobId),
  setOpenClip: (clipId: string | null) => ipcRenderer.send('engine:open-clip', clipId),
  pickLibraryFolder: () => invoke('library:pick-folder'),
  listLibrary: (subpath: string[], showExports: boolean, onFocus?: boolean) =>
    invoke('library:list', subpath, showExports, onFocus),
  getLibraryFolder: () => invoke('library:folder'),
  cancelLibraryThumb: (jobId: string) => invoke('library:cancel-thumb', jobId),
  checkLibraryClip: (path: string) => invoke('library:check', path),
  getLibraryThumb: (key: string, jobId: string) => invoke('library:thumb', key, jobId),
  recentDrafts: () => invoke('library:drafts'),
  draftSource: (key: string) => invoke('library:draft-source', key),
  removeDraft: (key: string) => invoke('library:remove-draft', key),
  openLibraryClip: (path: string, durationSec: number) => invoke('library:open', path, durationSec),
  saveClipSession: (key: string, session: ClipSession, edited: boolean) =>
    invoke('library:save-session', key, session, edited),
  markClipExported: (key: string, rev: number) => invoke('library:mark-exported', key, rev),
  cancelJob: (jobId: string) => invoke('engine:cancel-job', jobId),
  listPresets: () => invoke('presets:list'),
  savePreset: (preset: SavedPreset) => invoke('presets:save', preset),
  deletePreset: (id: string) => invoke('presets:delete', id),
  showInFolder: (filePath: string) => invoke('shell:show-in-folder', filePath),
  copyFileToClipboard: (filePath: string) => invoke('shell:copy-file', filePath),
  logError: (source: string, message: string, stack?: string) =>
    invoke('app:log-error', source, message, stack),
  openErrorLog: () => invoke('app:open-error-log'),
  onProgress: (cb: (progress: JobProgress) => void) => {
    const handler = (_ev: Electron.IpcRendererEvent, progress: JobProgress) => cb(progress)
    ipcRenderer.on('job:progress', handler)
    return () => ipcRenderer.removeListener('job:progress', handler)
  },
  onOpenClipPath: (cb: (filePath: string) => void) => {
    const handler = (_ev: Electron.IpcRendererEvent, filePath: string) => cb(filePath)
    ipcRenderer.on('app:open-clip-path', handler)
    return () => ipcRenderer.removeListener('app:open-clip-path', handler)
  },
  setCloseGuard: (state: CloseGuardState) => {
    ipcRenderer.send('app:set-close-guard', {
      updateBlocked: state.updateBlocked,
      hasUnexportedEdits: state.hasUnexportedEdits,
      isExporting: state.isExporting,
      fileName: state.fileName
    })
  }
}

contextBridge.exposeInMainWorld('clip2short', api)
