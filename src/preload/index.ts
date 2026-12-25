import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Clip2ShortApi } from '@shared/types'

/**
 * ipcRenderer.invoke wraps main-process errors as
 * "Error invoking remote method 'engine:export-short': Error: <message>".
 * Strip that prefix so the UI shows only the plain-language message.
 */
function invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
  return ipcRenderer.invoke(channel, ...args).catch((err: unknown) => {
    const raw = err instanceof Error ? err.message : String(err)
    throw new Error(raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, ''))
  }) as Promise<T>
}

function on<T>(channel: string, cb: (value: T) => void): () => void {
  const handler = (_ev: Electron.IpcRendererEvent, value: T) => cb(value)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api: Clip2ShortApi = {
  getPathForFile: (file) => webUtils.getPathForFile(file),
  openRelease: (...args) => invoke('app:open-release', ...args),
  checkForUpdates: () => invoke('app:check-updates'),
  installUpdate: (...args) => invoke('app:install-update', ...args),
  onUpdateProgress: (cb) => on('app:update-progress', cb),
  getCapabilities: () => invoke('engine:capabilities'),
  openFileDialog: () => invoke('dialog:open-clip'),
  planOutput: (...args) => invoke('engine:plan-output', ...args),
  pickOutputFolder: (...args) => invoke('dialog:pick-output-folder', ...args),
  importClip: (...args) => invoke('engine:import-clip', ...args),
  exportShort: (...args) => invoke('engine:export-short', ...args),
  downloadWhisperModel: (...args) => invoke('engine:download-model', ...args),
  detectFacecam: (...args) => invoke('facecam:detect', ...args),
  cancelFacecam: (...args) => invoke('facecam:cancel', ...args),
  getHoverFrames: (...args) => invoke('engine:hover-frames', ...args),
  cancelHoverFrames: (...args) => invoke('engine:cancel-hover-frames', ...args),
  detectSpeech: (...args) => invoke('engine:detect-speech', ...args),
  transcribeClip: (...args) => invoke('engine:transcribe-clip', ...args),
  setOpenClip: (clipId) => ipcRenderer.send('engine:open-clip', clipId),
  pickLibraryFolder: () => invoke('library:pick-folder'),
  listLibrary: (...args) => invoke('library:list', ...args),
  getLibraryFolder: () => invoke('library:folder'),
  cancelLibraryThumb: (...args) => invoke('library:cancel-thumb', ...args),
  checkLibraryClip: (...args) => invoke('library:check', ...args),
  getLibraryThumb: (...args) => invoke('library:thumb', ...args),
  recentDrafts: () => invoke('library:drafts'),
  draftSource: (...args) => invoke('library:draft-source', ...args),
  removeDraft: (...args) => invoke('library:remove-draft', ...args),
  openLibraryClip: (...args) => invoke('library:open', ...args),
  saveClipSession: (...args) => invoke('library:save-session', ...args),
  markClipExported: (...args) => invoke('library:mark-exported', ...args),
  cancelJob: (...args) => invoke('engine:cancel-job', ...args),
  listPresets: () => invoke('presets:list'),
  savePreset: (...args) => invoke('presets:save', ...args),
  deletePreset: (...args) => invoke('presets:delete', ...args),
  showInFolder: (...args) => invoke('shell:show-in-folder', ...args),
  copyFileToClipboard: (...args) => invoke('shell:copy-file', ...args),
  logError: (...args) => invoke('app:log-error', ...args),
  openErrorLog: () => invoke('app:open-error-log'),
  onProgress: (cb) => on('job:progress', cb),
  onOpenClipPath: (cb) => on('app:open-clip-path', cb),
  setCloseGuard: (state) => ipcRenderer.send('app:set-close-guard', state)
}

contextBridge.exposeInMainWorld('clip2short', api)
