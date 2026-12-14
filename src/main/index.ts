import { checkForUpdates, downloadUpdate } from './updates'
import { planOutputs } from './short-output'
import { outputDuration } from '@shared/pauses'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { open as openFile, rm, stat as statFileAsync, type FileHandle } from 'node:fs/promises'
import { execFile, spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  MessageChannelMain,
  protocol,
  shell,
  utilityProcess,
  type MessagePortMain,
  type UtilityProcess
} from 'electron'
import type {
  EngineCapabilities,
  ExportRequest,
  ExportResult,
  FacecamDetectRequest,
  FacecamDetection,
  FacecamSearchResult,
  JobProgress,
  SavedPreset,
  SpeechRequest,
  TranscribeRequest,
  WhisperModelId
} from '@shared/types'
import { releasePage, UpdateLimit } from './release'
import { getExportCaptionBand } from '@shared/caption-renderer'
import {
  IDLE_CLOSE_GUARD,
  getCloseConfirmationCopy,
  isCloseGuardActive,
  sanitizeCloseGuardState,
  type CloseGuardState
} from '@shared/close-guard'
import { EMPTY_LISTING } from '@shared/library'
import { parseByteRange } from '@shared/http-range'
import {
  CAPTION_RENDERER_CRASH_MESSAGE,
  formatEncoderLabel,
  getFallbackEncoders,
  isRecoverableEncoderError
} from '@shared/ffmpeg-args'
import { ErrorLog } from './error-log'
import { PresetsStore } from './presets-store'
import { ModelManager } from './model-manager'
import { Library } from './library'
import { thumbnailKey } from './thumbnail-cache'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      // Explicit CORS: the preview routes media://proxy audio through Web Audio (for volume above
      // 100%), which only receives real samples from CORS-approved media.
      corsEnabled: true,
      stream: true
    }
  }
])

/** Every media:// response carries these so `crossOrigin="anonymous"` media elements can load. */
const MEDIA_CORS_HEADERS = { 'Access-Control-Allow-Origin': '*' } as const

const ALLOWED_PROXY_ROOT = resolve(join(tmpdir(), 'clip2short-proxies'))

let mainWindow: BrowserWindow | null = null
let appQuitting = false
// Close confirmation: the editor reports whether closing would lose edits or stop an export
let closeGuard: CloseGuardState = IDLE_CLOSE_GUARD
let closeConfirmed = false
let closePromptOpen = false
let sessionEnding = false
let engineProc: UtilityProcess | null = null
let presetsStore: PresetsStore | null = null
let modelManager: ModelManager | null = null
let errorLog: ErrorLog | null = null
let library: Library | null = null
const activeCaptionWindows = new Map<string, BrowserWindow>()
const cancelledExportJobs = new Set<string>()
const exportMaxProgress = new Map<string, number>()
const pendingJobs = new Map<
  string,
  { resolve: (value: unknown) => void; reject: (err: Error) => void }
>()

// Electron 43+ always opens file dialogs in Downloads unless given a starting folder, and Windows
// no longer remembers the last folder. Remember it ourselves (default: the Videos folder, where
// OBS, ShadowPlay, and AMD ReLive save recordings).
type DialogDirKey = 'lastClipDir' | 'lastExportDir'

function dialogStatePath(): string {
  return join(app.getPath('userData'), 'dialog-folders.json')
}

function readDialogState(): Partial<Record<DialogDirKey, string>> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(dialogStatePath(), 'utf8'))
    return parsed && typeof parsed === 'object' ? (parsed as Partial<Record<DialogDirKey, string>>) : {}
  } catch {
    return {}
  }
}

function getDialogStartDir(key: DialogDirKey): string {
  const remembered = readDialogState()[key]
  if (typeof remembered === 'string' && remembered && existsSync(remembered)) return remembered
  try {
    return app.getPath('videos')
  } catch {
    return app.getPath('home')
  }
}

function rememberDialogDir(key: DialogDirKey, dir: string): void {
  try {
    writeFileSync(dialogStatePath(), JSON.stringify({ ...readDialogState(), [key]: dir }), 'utf8')
  } catch {
    // Best-effort convenience only
  }
}

function isInsideProxyRoot(candidatePath: string): boolean {
  const resolved = resolve(candidatePath)
  const prefix = ALLOWED_PROXY_ROOT.endsWith(sep) ? ALLOWED_PROXY_ROOT : `${ALLOWED_PROXY_ROOT}${sep}`
  if (process.platform === 'win32') {
    return resolved.toLowerCase().startsWith(prefix.toLowerCase())
  }
  return resolved.startsWith(prefix)
}

function sendProgressToRenderer(progress: JobProgress): void {
  if (progress.kind === 'export') {
    const prev = exportMaxProgress.get(progress.jobId) ?? 0
    if (progress.percent > prev) {
      exportMaxProgress.set(progress.jobId, progress.percent)
    }
  }
  mainWindow?.webContents.send('job:progress', progress)
}

function startEngine(): UtilityProcess {
  if (engineProc) return engineProc
  const engineEntry = join(__dirname, 'engine.js')
  const proc = utilityProcess.fork(engineEntry, [], {
    serviceName: 'clip2short-media-engine'
  })

  proc.on(
    'message',
    (msg: {
      id?: string
      type?: string
      ok?: boolean
      result?: unknown
      error?: string
      progress?: JobProgress
    }) => {
      if (msg.type === 'progress' && msg.progress) {
        sendProgressToRenderer(msg.progress)
        return
      }
      if (msg.id && pendingJobs.has(msg.id)) {
        const waiter = pendingJobs.get(msg.id)!
        pendingJobs.delete(msg.id)
        if (msg.ok) waiter.resolve(msg.result)
        else waiter.reject(new Error(msg.error || 'Media engine job failed'))
      }
    }
  )

  proc.on('exit', () => {
    engineProc = null
    for (const [id, waiter] of pendingJobs) {
      waiter.reject(new Error('Media engine exited unexpectedly'))
      pendingJobs.delete(id)
    }
  })

  engineProc = proc
  return proc
}

function callEngine<T>(payload: Record<string, unknown>, ports?: MessagePortMain[]): Promise<T> {
  // While quitting, never respawn the engine (e.g. an export retrying with a fallback encoder)
  if (appQuitting) {
    return Promise.reject(new Error('CANCELLED'))
  }
  const proc = startEngine()
  const id = randomUUID()
  return new Promise<T>((resolvePromise, reject) => {
    pendingJobs.set(id, {
      resolve: (val) => resolvePromise(val as T),
      reject
    })
    proc.postMessage(
      {
        ...payload,
        id,
        resourcesPath: app.isPackaged ? process.resourcesPath : undefined,
        userDataPath: app.getPath('userData')
      },
      ports
    )
  })
}

const FACECAM_TIMEOUT_MS = 8000
/** Running searches by id, so one search never cancels another */
const facecamSearches = new Map<string, () => void>()

/**
 * Looks for the webcam overlay in its own short-lived process, so it can be killed at any moment
 * without touching imports or exports. Failures count as "no facecam"; only a stop is 'cancelled'.
 */
async function detectFacecamInProcess(
  searchId: string,
  req: FacecamDetectRequest
): Promise<FacecamSearchResult> {
  let stopped = false
  facecamSearches.set(searchId, () => {
    stopped = true
  })
  try {
    const caps = await callEngine<EngineCapabilities>({ type: 'capabilities' })
    const { ffmpegPath } = caps
    if (stopped || appQuitting) return { status: 'cancelled' }
    if (!ffmpegPath || !caps.lgplVerified) return { status: 'none' }

    return await new Promise<FacecamSearchResult>((resolvePromise) => {
      const proc = utilityProcess.fork(join(__dirname, 'facecam.js'), [], {
        serviceName: 'clip2short-facecam'
      })
      let settled = false
      const finish = (result: FacecamSearchResult, problem?: string): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (problem) errorLog?.append('facecam', problem)
        resolvePromise(result)
        // Ask first so it can stop its FFmpeg children, then make sure it is gone
        try {
          proc.postMessage({ type: 'cancel' })
        } catch {
          // Already exited
        }
        setTimeout(() => proc.kill(), 500)
      }
      const timer = setTimeout(
        () => finish({ status: 'none' }, 'Detection timed out'),
        FACECAM_TIMEOUT_MS
      )
      facecamSearches.set(searchId, () => finish({ status: 'cancelled' }))
      proc.on('message', (msg: { ok: boolean; result?: FacecamDetection | null; error?: string }) => {
        if (msg.ok && msg.result) finish({ status: 'found', facecam: msg.result })
        else finish({ status: 'none' }, msg.ok ? undefined : msg.error)
      })
      proc.on('exit', (code) => finish({ status: 'none' }, `Detection process exited (${code})`))
      // Fields are listed one by one: the program to run never comes from the page
      proc.postMessage({
        type: 'detect',
        ffmpegPath,
        proxyPath: req.proxyPath,
        durationSec: req.durationSec,
        sourceWidth: req.sourceWidth,
        sourceHeight: req.sourceHeight,
        resourceDirs: app.isPackaged
          ? [join(process.resourcesPath, 'facecam')]
          : [join(app.getAppPath(), 'vendor', 'facecam')]
      })
    })
  } finally {
    facecamSearches.delete(searchId)
  }
}

// Lease windows exclusively. Concurrent exports never share a canvas or message port.
let idleCaptionWindow: BrowserWindow | null = null
let idleCaptionTimer: NodeJS.Timeout | undefined

function takeIdleCaptionWindow(): BrowserWindow | null {
  clearTimeout(idleCaptionTimer)
  const win = idleCaptionWindow
  idleCaptionWindow = null
  return win && !win.isDestroyed() ? win : null
}

function releaseCaptionWindow(jobId: string): void {
  const win = activeCaptionWindows.get(jobId)
  if (!win || win.isDestroyed() || win.webContents.isCrashed() || idleCaptionWindow || appQuitting) {
    destroyCaptionWindow(jobId)
    return
  }
  activeCaptionWindows.delete(jobId)
  idleCaptionWindow = win
  idleCaptionTimer = setTimeout(() => takeIdleCaptionWindow()?.destroy(), 60_000)
}

async function createHiddenCaptionWindow(): Promise<BrowserWindow> {
  const idle = takeIdleCaptionWindow()
  if (idle && !idle.webContents.isCrashed()) return idle
  idle?.destroy()
  const win = new BrowserWindow({
    width: 1080,
    height: 640,
    show: false,
    paintWhenInitiallyHidden: true,
    frame: false,
    transparent: true,
    skipTaskbar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/caption-export.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  })

  try {
    if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
      const base = process.env.ELECTRON_RENDERER_URL.replace(/\/$/, '')
      await win.loadURL(`${base}/caption-export.html`)
    } else {
      await win.loadFile(join(__dirname, '../renderer/caption-export.html'))
    }
  } catch (error) {
    win.destroy()
    throw error
  }
  return win
}

function destroyCaptionWindow(jobId: string): void {
  const win = activeCaptionWindows.get(jobId)
  if (!win) return
  activeCaptionWindows.delete(jobId)
  try {
    if (!win.isDestroyed()) win.destroy()
  } catch {
    // Ignore already destroyed
  }
}

const MEDIA_STREAM_CHUNK_BYTES = 2 * 1024 * 1024
const MEDIA_STAT_CACHE_TTL_MS = 5000
const ALLOWED_MEDIA_EXTENSIONS = new Set(['.mp4', '.m4a'])
const mediaStatCache = new Map<string, { size: number; expiresAt: number }>()

async function getCachedMediaFileSize(filePath: string): Promise<number | null> {
  const now = Date.now()
  const cached = mediaStatCache.get(filePath)
  if (cached && cached.expiresAt > now) {
    return cached.size
  }
  try {
    const st = await statFileAsync(filePath)
    if (!st.isFile()) {
      mediaStatCache.delete(filePath)
      return null
    }
    if (mediaStatCache.size > 128) {
      mediaStatCache.clear()
    }
    mediaStatCache.set(filePath, { size: st.size, expiresAt: now + MEDIA_STAT_CACHE_TTL_MS })
    return st.size
  } catch {
    mediaStatCache.delete(filePath)
    return null
  }
}

function createFileRangeWebStream(
  filePath: string,
  start: number,
  end: number,
  signal?: AbortSignal
): ReadableStream<Uint8Array> {
  let position = start
  let cancelled = false

  const onAbort = () => {
    cancelled = true
  }
  signal?.addEventListener('abort', onAbort, { once: true })

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (cancelled || signal?.aborted) {
        signal?.removeEventListener('abort', onAbort)
        try {
          controller.close()
        } catch {
          // Stream may already be closed/cancelled
        }
        return
      }
      const remaining = end - position + 1
      if (remaining <= 0) {
        signal?.removeEventListener('abort', onAbort)
        controller.close()
        return
      }
      let fh: FileHandle | null = null
      try {
        fh = await openFile(filePath, 'r')
        if (cancelled || signal?.aborted) {
          return
        }
        const toRead = Math.min(MEDIA_STREAM_CHUNK_BYTES, remaining)
        const buf = new Uint8Array(toRead)
        const { bytesRead } = await fh.read(buf, 0, toRead, position)
        if (cancelled || signal?.aborted) {
          return
        }
        if (bytesRead <= 0) {
          signal?.removeEventListener('abort', onAbort)
          controller.close()
          return
        }
        position += bytesRead
        controller.enqueue(bytesRead === toRead ? buf : buf.subarray(0, bytesRead))
        if (position > end) {
          signal?.removeEventListener('abort', onAbort)
          controller.close()
        }
      } catch (err) {
        mediaStatCache.delete(filePath)
        signal?.removeEventListener('abort', onAbort)
        if (!cancelled && !signal?.aborted) {
          try {
            controller.error(err)
          } catch {
            // Stream may already be cancelled
          }
        }
      } finally {
        if (fh) {
          try {
            await fh.close()
          } catch {
            // Ignore already-closed handle
          }
        }
      }
    },
    cancel() {
      cancelled = true
      signal?.removeEventListener('abort', onAbort)
    }
  })
}

function registerMediaProtocol(): void {
  protocol.handle('media', async (request) => {
    const url = new URL(request.url)
    if (url.hostname === 'thumb') {
      const key = thumbnailKey(url)
      if (!key) return new Response(null, { status: 403 })
      const jpeg = await library?.thumbnails.read(key)
      if (!jpeg) return new Response(null, { status: 404 })
      return new Response(request.method === 'HEAD' ? null : new Uint8Array(jpeg), {
        headers: {
          'Content-Type': 'image/jpeg',
          'Content-Length': String(jpeg.length),
          'Cache-Control': 'private, max-age=31536000, immutable'
        }
      })
    }
    if (url.hostname !== 'proxy') {
      return new Response('Forbidden', { status: 403, headers: MEDIA_CORS_HEADERS })
    }

    const encodedPath = url.pathname.replace(/^\/+/, '')
    let filePath: string
    try {
      filePath = decodeURIComponent(encodedPath)
    } catch {
      return new Response('Invalid media path', { status: 400, headers: MEDIA_CORS_HEADERS })
    }

    const ext = extname(filePath).toLowerCase()
    if (!filePath || !isInsideProxyRoot(filePath) || !ALLOWED_MEDIA_EXTENSIONS.has(ext)) {
      return new Response('Forbidden', { status: 403, headers: MEDIA_CORS_HEADERS })
    }

    const fileSize = await getCachedMediaFileSize(filePath)
    if (fileSize === null) {
      return new Response('Media file not found', { status: 404, headers: MEDIA_CORS_HEADERS })
    }

    const contentType = ext === '.m4a' ? 'audio/mp4' : 'video/mp4'
    const baseHeaders = {
      ...MEDIA_CORS_HEADERS,
      'Accept-Ranges': 'bytes',
      'Content-Type': contentType,
      'Cache-Control': 'no-store'
    }

    if (request.method === 'HEAD') {
      return new Response(null, {
        status: 200,
        headers: { ...baseHeaders, 'Content-Length': String(fileSize) }
      })
    }

    const range = parseByteRange(request.headers.get('range'), fileSize)

    if (range.kind === 'unsatisfiable') {
      return new Response(null, {
        status: 416,
        headers: { ...MEDIA_CORS_HEADERS, 'Content-Range': `bytes */${fileSize}` }
      })
    }

    if (fileSize === 0) {
      return new Response(null, {
        status: 200,
        headers: { ...baseHeaders, 'Content-Length': '0' }
      })
    }

    if (range.kind === 'partial') {
      const { start, end } = range
      const stream = createFileRangeWebStream(filePath, start, end, request.signal)
      return new Response(stream, {
        status: 206,
        headers: {
          ...baseHeaders,
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Content-Length': String(end - start + 1)
        }
      })
    }

    const stream = createFileRangeWebStream(filePath, 0, fileSize - 1, request.signal)
    return new Response(stream, {
      status: 200,
      headers: { ...baseHeaders, 'Content-Length': String(fileSize) }
    })
  })
}

/** Asks before closing the editor would lose unexported edits or stop an export. */
async function confirmCloseWithUser(): Promise<void> {
  const win = mainWindow
  if (!win || win.isDestroyed() || closePromptOpen) return
  closePromptOpen = true
  try {
    const copy = getCloseConfirmationCopy(closeGuard)
    if (win.isMinimized()) win.restore()
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      title: 'Clip2Short',
      message: copy.message,
      detail: copy.detail,
      buttons: [copy.confirmLabel, copy.cancelLabel],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    })
    if (response !== 0 || win.isDestroyed()) return
    closeConfirmed = true
    win.close()
  } finally {
    closePromptOpen = false
  }
}

function createWindow(): void {
  const captureW = !app.isPackaged ? Number(process.env.C2S_WIN_W || 0) : 0
  const captureH = !app.isPackaged ? Number(process.env.C2S_WIN_H || 0) : 0
  const windowWidth = captureW >= 1020 ? captureW : 1360
  const windowHeight = captureH >= 680 ? captureH : 860

  const devIconPath = join(app.getAppPath(), 'build', 'icon.ico')
  mainWindow = new BrowserWindow({
    width: windowWidth,
    height: windowHeight,
    minWidth: 1020,
    minHeight: 680,
    ...(!app.isPackaged && existsSync(devIconPath) ? { icon: devIconPath } : {}),
    titleBarStyle: 'hidden',
    ...(process.platform === 'win32'
      ? {
          titleBarOverlay: {
            color: '#00000000',
            symbolColor: '#e4e5e9',
            height: 39
          }
        }
      : {}),
    backgroundColor: '#111214',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  // Warn before closing would throw away unexported edits or stop a running export
  mainWindow.on('close', (event) => {
    if (closeConfirmed || sessionEnding || !isCloseGuardActive(closeGuard)) return
    event.preventDefault()
    void confirmCloseWithUser()
  })
  // Never hold up a Windows shutdown, restart or sign-out with a dialog
  mainWindow.on('query-session-end', () => {
    sessionEnding = true
  })
  // A crashed or reloaded editor has nothing left to protect until it reports again
  mainWindow.webContents.on('render-process-gone', () => {
    closeGuard = IDLE_CLOSE_GUARD
  })
  mainWindow.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) closeGuard = IDLE_CLOSE_GUARD
  })

  // Closing the editor quits the app even while a hidden caption-render window is open
  // (otherwise 'window-all-closed' never fires and an export keeps running invisibly).
  mainWindow.on('closed', () => {
    mainWindow = null
    app.quit()
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
    // Dev-only screenshot run (npm run verify:ui): optionally open a clip, then capture and quit
    const captureDir = app.isPackaged ? undefined : process.env.C2S_CAPTURE_DIR
    if (!captureDir || !mainWindow) return
    const win = mainWindow
    const runCapture = () => {
      const hwndBuf = win.getNativeWindowHandle()
      const hwnd =
        hwndBuf.length >= 8 ? hwndBuf.readBigUInt64LE(0).toString() : String(hwndBuf.readUInt32LE(0))
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          join(app.getAppPath(), 'scripts', 'capture-hwnd.ps1'),
          '-Hwnd',
          hwnd,
          '-OutDir',
          captureDir
        ],
        () => {
          // Automated screenshot runs must never stop on a close confirmation
          closeConfirmed = true
          app.quit()
        }
      )
    }
    const captureClip = process.env.C2S_CAPTURE_CLIP
    if (!captureClip || !existsSync(captureClip)) {
      setTimeout(runCapture, 900)
      return
    }
    setTimeout(async () => {
      try {
        win.webContents.send('app:open-clip-path', captureClip)
        const deadline = Date.now() + 40000
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 400))
          const ready = await win.webContents.executeJavaScript(
            `(document.querySelector('video')?.readyState ?? 0) >= 2`
          )
          if (ready) break
        }
        await new Promise((r) => setTimeout(r, 800))
      } finally {
        runCapture()
      }
    }, 700)
  })

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle('app:open-release', (_event, version: string | null) => shell.openExternal(releasePage(version)))
  ipcMain.handle('app:check-updates', async () => {
    const current = app.getVersion()
    const canInstall = app.isPackaged && process.platform === 'win32'
    try {
      return { ...await checkForUpdates(current), canInstall }
    } catch (error) {
      if (error instanceof UpdateLimit) return { current, canInstall, update: null, retryAt: error.retryAt }
      throw error
    }
  })
  const installer = join(app.getPath('userData'), 'Clip2Short-Update.exe')
  let updating = false
  const cleanup = rm(installer, { force: true }).catch(() => {})
  const blocked = () => appQuitting || closeGuard.updateBlocked || isCloseGuardActive(closeGuard)
  ipcMain.handle('app:install-update', async (event, version: string) => {
    const win = mainWindow
    if (!app.isPackaged || process.platform !== 'win32' || !win || event.sender !== win.webContents) {
      throw new Error('Updates require an installed Windows build')
    }
    if (updating || blocked()) return 'blocked'
    updating = true
    try {
      await cleanup
      await downloadUpdate(app.getVersion(), version, installer, (percent) => {
        if (!event.sender.isDestroyed()) event.sender.send('app:update-progress', percent)
      })
      if (blocked() || win.isDestroyed()) return 'blocked'
      win.setEnabled(false)
      pendingInstaller = installer
      app.quit()
      return 'restarting'
    } catch (error) {
      if (error instanceof UpdateLimit) return { retryAt: error.retryAt }
      throw error
    } finally {
      if (!pendingInstaller) updating = false
    }
  })
  ipcMain.handle('engine:capabilities', () => callEngine({ type: 'capabilities' }))

  ipcMain.handle('dialog:open-clip', async () => {
    if (!mainWindow) return null
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose a gameplay or stream clip',
      defaultPath: getDialogStartDir('lastClipDir'),
      properties: ['openFile'],
      filters: [
        { name: 'Video Files', extensions: ['mp4', 'mkv', 'mov', 'webm', 'avi', 'm4v'] },
        { name: 'All Files', extensions: ['*'] }
      ]
    })
    const picked = res.canceled ? null : (res.filePaths[0] ?? null)
    if (picked) rememberDialogDir('lastClipDir', dirname(picked))
    return picked
  })

  ipcMain.handle('engine:plan-outputs', (_ev, ...args: Parameters<typeof planOutputs>) =>
    planOutputs(...args)
  )

  ipcMain.handle('dialog:pick-output-folder', async (_ev, currentDir?: string) => {
    if (!mainWindow) return null
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose export folder',
      defaultPath:
        typeof currentDir === 'string' && currentDir && existsSync(currentDir)
          ? currentDir
          : getDialogStartDir('lastExportDir'),
      properties: ['openDirectory', 'createDirectory']
    })
    const picked = res.canceled ? null : (res.filePaths[0] ?? null)
    if (picked) rememberDialogDir('lastExportDir', picked)
    return picked
  })

  ipcMain.handle(
    'engine:import-clip',
    (_ev, filePath: string, jobId: string) => callEngine({ type: 'import', filePath, jobId })
  )
  ipcMain.on('engine:open-clip', (_ev, clipId: unknown) => {
    const id = typeof clipId === 'string' && /^[0-9a-f]{14}$/.test(clipId) ? clipId : null
    callEngine({ type: 'open-clip', clipId: id }).catch(() => {})
  })

  ipcMain.handle('library:pick-folder', async () => {
    if (!mainWindow) return false
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose the folder with your clips',
      defaultPath: library?.getFolder() ?? app.getPath('videos'),
      properties: ['openDirectory']
    })
    const picked = res.canceled ? null : (res.filePaths[0] ?? null)
    if (picked) library?.setFolder(picked)
    return picked !== null
  })
  ipcMain.handle(
    'library:list',
    (_ev, subpath: unknown, showExports: unknown, onFocus: unknown, page: number) =>
      library?.list(subpath, showExports === true, onFocus === true, page) ?? EMPTY_LISTING
  )
  ipcMain.handle('library:check', (_ev, path: unknown) =>
    typeof path === 'string' && library ? library.check(path) : 'missing'
  )
  ipcMain.handle('library:thumb', (_ev, key: string, jobId: string) =>
    typeof jobId === 'string' ? (library?.thumb(key, jobId) ?? null) : null
  )
  ipcMain.handle('library:drafts', () => library?.recentDrafts() ?? [])
  ipcMain.handle('library:draft-source', (_ev, key: string) => library?.draftSource(key) ?? null)
  ipcMain.handle('library:remove-draft', async (_ev, key: string) => {
    if (!library || !mainWindow) return false
    const draft = (await library.recentDrafts()).find((item) => item.key === key)
    if (!draft) return false
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      message: `Remove the draft for ${draft.name}?`,
      detail: 'This deletes the saved edits for every Short in this recording. The recording and exported videos stay on disk.',
      buttons: ['Cancel', 'Remove draft'],
      defaultId: 0,
      cancelId: 0
    })
    if (response === 0) return false
    if (!(await library.removeDraft(key))) throw new Error('Could not remove draft')
    return true
  })
  ipcMain.handle('library:open', (_ev, path: unknown, durationSec: unknown, draftKey?: string) =>
    typeof path === 'string' && typeof durationSec === 'number' && Number.isFinite(durationSec)
      ? (library?.openClip(path, durationSec, draftKey) ?? null)
      : null
  )
  ipcMain.handle(
    'library:save-session',
    (_ev, key: string, session: unknown, edited: unknown) =>
      library?.saveSession(key, session, edited === true) ?? false
  )
  ipcMain.handle('library:folder', () => library?.getFolder() ?? null)
  ipcMain.handle('library:cancel-thumb', async (_ev, jobId: string) => {
    if (library?.isMakingThumb(jobId)) await callEngine({ type: 'cancel', jobId })
  })
  ipcMain.handle('library:mark-exported', (_ev, key: string, rev: number) =>
    library?.markExported(key, rev)
  )

  ipcMain.handle(
    'engine:download-model',
    async (_ev, modelId: WhisperModelId, jobId: string): Promise<EngineCapabilities> => {
      if (!modelManager) {
        throw new Error('Model manager is not initialized.')
      }
      await modelManager.ensureModel(modelId, jobId, sendProgressToRenderer)
      return callEngine<EngineCapabilities>({ type: 'capabilities', refresh: 'models' })
    }
  )

  ipcMain.handle(
    'facecam:detect',
    async (_ev, searchId: string, req: FacecamDetectRequest): Promise<FacecamSearchResult> => {
      const numbers = [req?.durationSec, req?.sourceWidth, req?.sourceHeight]
      if (
        typeof searchId !== 'string' ||
        typeof req?.proxyPath !== 'string' ||
        !numbers.every((n) => Number.isFinite(n) && n > 0 && n < 1e6) ||
        !isInsideProxyRoot(req.proxyPath) ||
        !existsSync(req.proxyPath)
      ) {
        return { status: 'none' }
      }
      return detectFacecamInProcess(searchId, req).catch((err: unknown) => {
        errorLog?.append('facecam', err instanceof Error ? err.message : String(err))
        return { status: 'none' }
      })
    }
  )
  ipcMain.handle('facecam:cancel', (_ev, searchId: string) => facecamSearches.get(searchId)?.())

  ipcMain.handle('engine:detect-speech', async (_ev, request: SpeechRequest, jobId: string) => {
    if (!modelManager) throw new Error('Speech detector unavailable.')
    await modelManager.ensureDetector(jobId, (p) => sendProgressToRenderer({ ...p, kind: 'speech' }))
    return callEngine({ type: 'detect-speech', request, jobId })
  })

  ipcMain.handle(
    'engine:transcribe-clip',
    (_ev, request: TranscribeRequest, jobId: string) =>
      callEngine({ type: 'transcribe', request, jobId })
  )

  ipcMain.handle(
    'engine:export-short',
    async (_ev, request: ExportRequest, jobId: string): Promise<ExportResult> => {
      const caps = await callEngine<EngineCapabilities>({ type: 'capabilities' })
      const encoderCandidates = getFallbackEncoders(caps.selectedEncoder, caps.availableEncoders)
      const hasActiveCaptions =
        Boolean(request.captions?.style.enabled) &&
        Boolean(request.captions?.doc.words.some((w) => !w.deleted && w.text.trim().length > 0))

      try {
        let lastErr: unknown = null
        for (let idx = 0; idx < encoderCandidates.length; idx++) {
          if (cancelledExportJobs.has(jobId)) {
            throw new Error('CANCELLED')
          }
          exportMaxProgress.set(jobId, 0)
          const encoderOverride = encoderCandidates[idx]
          if (idx > 0) {
            sendProgressToRenderer({
              jobId,
              kind: 'export',
              stage: `Retrying with ${formatEncoderLabel(encoderOverride)} encoder…`,
              percent: 2,
              etaSec: null
            })
          }

          try {
            if (!hasActiveCaptions || !request.captions) {
              const plain = await callEngine<ExportResult>({
                type: 'export',
                request,
                jobId,
                encoderOverride
              })
              await library?.recordOwnOutput(plain.outputPath)
              return plain
            }

            const duration = outputDuration(request.trim)
            const totalFrames = Math.max(1, Math.ceil(duration * request.settings.fps - 1e-8))
            const bandRect = getExportCaptionBand(request.captions.style)

            const captionWin = await createHiddenCaptionWindow()
            activeCaptionWindows.set(jobId, captionWin)
            // If the caption renderer crashes (GPU reset, out of memory), fail the export with a clear
            // message instead of leaving FFmpeg waiting for caption frames forever.
            const contents = captionWin.webContents
            const failRenderer = () => {
              if (cancelledExportJobs.has(jobId)) return
              errorLog?.append('export', CAPTION_RENDERER_CRASH_MESSAGE)
              callEngine({ type: 'fail-job', jobId, reason: CAPTION_RENDERER_CRASH_MESSAGE }).catch(
                () => {}
              )
            }
            contents.once('render-process-gone', failRenderer)
            let completed = false
            const { port1, port2 } = new MessageChannelMain()

            try {
              if (cancelledExportJobs.has(jobId) || appQuitting) throw new Error('CANCELLED')
              const exportPromise = callEngine<ExportResult>(
                {
                  type: 'export',
                  request,
                  jobId,
                  encoderOverride,
                  captionOverlay: { bandY: bandRect.y, bandHeight: bandRect.h },
                  captionTotalFrames: totalFrames
                },
                [port2]
              )

              captionWin.webContents.postMessage(
                'caption-export:port',
                {
                  doc: request.captions.doc,
                  style: request.captions.style,
                  trim: request.trim,
                  fps: request.settings.fps,
                  totalFrames,
                  bandRect
                },
                [port1]
              )

              const captioned = await exportPromise
              await library?.recordOwnOutput(captioned.outputPath)
              completed = true
              return captioned
            } finally {
              contents.removeListener('render-process-gone', failRenderer)
              if (completed) releaseCaptionWindow(jobId)
              else destroyCaptionWindow(jobId)
            }
          } catch (err) {
            lastErr = err
            const msg = err instanceof Error ? err.message : String(err)
            const attemptProgress = exportMaxProgress.get(jobId) ?? 0
            const shouldFallback =
              !cancelledExportJobs.has(jobId) &&
              idx < encoderCandidates.length - 1 &&
              isRecoverableEncoderError(msg, attemptProgress)

            errorLog?.append(
              'export',
              shouldFallback
                ? `Encoder ${encoderOverride} failed at ${attemptProgress}% (trying fallback): ${msg}`
                : `Export failed (${encoderOverride}): ${msg}`,
              err instanceof Error ? err.stack : undefined
            )
            if (!shouldFallback) {
              throw err
            }
            // Encoder failed at runtime (e.g. GPU driver update): invalidate cached capabilities so future runs re-probe
            void callEngine({ type: 'invalidate-capabilities' }).catch(() => {})
          }
        }
        throw lastErr instanceof Error ? lastErr : new Error('Export failed')
      } finally {
        cancelledExportJobs.delete(jobId)
        exportMaxProgress.delete(jobId)
      }
    }
  )

  ipcMain.handle('engine:cancel-job', async (_ev, jobId: string) => {
    cancelledExportJobs.add(jobId)
    modelManager?.cancelByJobId(jobId)
    destroyCaptionWindow(jobId)
    await callEngine({ type: 'cancel', jobId })
  })

  ipcMain.handle('app:log-error', (_ev, source: string, message: string, stack?: string) => {
    errorLog?.append(source, message, stack)
  })

  ipcMain.handle('app:open-error-log', () => {
    if (!errorLog) return
    const path = errorLog.ensureExists()
    shell.showItemInFolder(path)
  })

  ipcMain.on('app:set-close-guard', (event, state: unknown) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return
    closeGuard = sanitizeCloseGuardState(state)
  })

  ipcMain.handle('presets:list', () => presetsStore?.list() ?? [])
  ipcMain.handle('presets:save', (_ev, preset: SavedPreset) => presetsStore?.save(preset) ?? [])
  ipcMain.handle('presets:delete', (_ev, id: string) => presetsStore?.remove(id) ?? [])

  ipcMain.handle('shell:show-in-folder', (_ev, filePath: string) => {
    shell.showItemInFolder(filePath)
  })

  ipcMain.handle('shell:copy-file', (_ev, filePath: string) => {
    return new Promise<void>((resolvePromise, reject) => {
      if (process.platform === 'win32') {
        execFile(
          'powershell.exe',
          ['-NoProfile', '-Command', 'Set-Clipboard -LiteralPath $env:C2S_PATH -ErrorAction Stop'],
          { env: { ...process.env, C2S_PATH: filePath } },
          (err) => (err ? reject(err) : resolvePromise())
        )
      } else {
        reject(new Error('File copying requires Windows.'))
      }
    })
  })
}

/** Immediate engine stop for fatal errors (no cleanup wait). */
function forceKillEngine(): void {
  takeIdleCaptionWindow()?.destroy()
  for (const jobId of Array.from(activeCaptionWindows.keys())) {
    destroyCaptionWindow(jobId)
  }
  const proc = engineProc
  engineProc = null
  if (!proc) return
  try {
    proc.kill()
  } catch {
    // Already exited
  }
}

/**
 * Asks the media engine to stop FFmpeg, wait for it to release files, and delete any partial
 * export, then waits (up to a few seconds) for the engine to exit before the app quits.
 */
function shutdownEngineGracefully(): Promise<void> {
  takeIdleCaptionWindow()?.destroy()
  for (const jobId of Array.from(activeCaptionWindows.keys())) {
    destroyCaptionWindow(jobId)
  }
  const proc = engineProc
  engineProc = null
  if (!proc) return Promise.resolve()
  return new Promise((resolvePromise) => {
    const finish = () => {
      clearTimeout(timer)
      resolvePromise()
    }
    const timer = setTimeout(() => {
      try {
        proc.kill()
      } catch {
        // Already exited
      }
      resolvePromise()
    }, 4000)
    proc.once('exit', finish)
    try {
      proc.postMessage({ id: randomUUID(), type: 'shutdown' })
    } catch {
      try {
        proc.kill()
      } catch {
        // Already exited
      }
      finish()
    }
  })
}

const OPENABLE_VIDEO_EXTENSIONS = new Set(['.mp4', '.mkv', '.mov', '.webm', '.avi', '.m4v'])

/** Finds a video file path in a command line (e.g. a clip dropped onto the app's shortcut). */
function findClipPathInArgv(argv: string[]): string | null {
  for (let i = argv.length - 1; i >= 1; i--) {
    const arg = argv[i]
    if (!arg || arg.startsWith('-')) continue
    if (!OPENABLE_VIDEO_EXTENSIONS.has(extname(arg).toLowerCase())) continue
    try {
      if (statSync(arg).isFile()) return resolve(arg)
    } catch {
      // Not a readable file
    }
  }
  return null
}

function isSameAppDocument(targetUrl: string, currentUrl: string): boolean {
  try {
    const target = new URL(targetUrl)
    const current = new URL(currentUrl)
    return (
      target.protocol === current.protocol &&
      target.host === current.host &&
      target.pathname === current.pathname
    )
  } catch {
    return false
  }
}

// Navigation guards: the app UI never navigates anywhere, so block every attempt (a stray dropped
// file, a link, or injected content) from replacing the editor, and never open new windows.
app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', (event) => {
    if (!isSameAppDocument(event.url, contents.getURL())) {
      event.preventDefault()
    }
  })
  contents.on('will-attach-webview', (event) => {
    event.preventDefault()
  })
})

// One Clip2Short at a time: two windows would share (and prune) the same preview cache.
const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    const clipPath = findClipPathInArgv(argv)
    if (clipPath) {
      mainWindow.webContents.send('app:open-clip-path', clipPath)
    }
  })
}

app.whenReady().then(() => {
  if (!hasSingleInstanceLock) return
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.clip2short.app')
  }
  const userDataPath = app.getPath('userData')
  errorLog = new ErrorLog(userDataPath)
  process.on('uncaughtException', (err) => {
    errorLog?.append('main:uncaughtException', err.message, err.stack)
    try {
      dialog.showErrorBox(
        'Clip2Short encountered a fatal error',
        `${err.message || 'Unexpected error'}\n\nDetails were saved to:\n${errorLog?.getLogPath() ?? 'the error log'}`
      )
    } catch {
      // Ignore if dialog cannot be displayed during shutdown
    }
    forceKillEngine()
    app.exit(1)
  })
  process.on('unhandledRejection', (reason) => {
    const err = reason instanceof Error ? reason : new Error(String(reason))
    errorLog?.append('main:unhandledRejection', err.message, err.stack)
  })
  presetsStore = new PresetsStore(userDataPath)
  modelManager = new ModelManager(userDataPath, app.isPackaged ? process.resourcesPath : undefined)
  // Electron's built-in default menu is invisible here (custom title bar) but still binds
  // Ctrl+R / Ctrl+Shift+R (reload, which silently wipes the open clip and edits), DevTools and
  // zoom shortcuts. The installed app needs none of them; dev builds keep them for debugging.
  // Text fields keep Ctrl+C / Ctrl+V / Ctrl+Z, which Chromium handles without a menu on Windows.
  if (app.isPackaged) Menu.setApplicationMenu(null)
  library = new Library({
    userDataPath,
    onError: (message) => errorLog?.append('library', message),
    makeThumb: (filePath, jobId) => callEngine({ type: 'thumb', filePath, jobId })
  })
  registerMediaProtocol()
  registerIpcHandlers()
  startEngine()
  // Warm capabilities in parallel with BrowserWindow creation so the start screen is clickable right away
  void callEngine({ type: 'capabilities' }).catch(() => {})
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

let engineShutdownComplete = false
let pendingInstaller: string | undefined
app.on('before-quit', (event) => {
  if (engineShutdownComplete || !hasSingleInstanceLock) return
  // A quit that didn't start by closing the window (for example a menu Exit): send it through
  // the window's close confirmation first, and only stop the engine once the user agrees, so
  // "Keep editing" leaves everything working.
  if (
    mainWindow &&
    !mainWindow.isDestroyed() &&
    !closeConfirmed &&
    !sessionEnding &&
    isCloseGuardActive(closeGuard)
  ) {
    event.preventDefault()
    mainWindow.close()
    return
  }
  event.preventDefault()
  if (appQuitting) return
  appQuitting = true
  library?.stopWatching()
  for (const stop of Array.from(facecamSearches.values())) stop()
  void Promise.allSettled([shutdownEngineGracefully(), library?.flush()]).finally(() => {
    engineShutdownComplete = true
    if (pendingInstaller) {
      // Start setup only after the engine has stopped and draft writes have finished.
      const setup = spawn(pendingInstaller, ['/S', '--updated', '--force-run'], {
        detached: true, stdio: 'ignore', cwd: app.getPath('userData')
      })
      setup.once('error', () => {
        dialog.showErrorBox('Update failed', 'Windows could not start the installer. Clip2Short will reopen.')
        app.relaunch()
        app.quit()
      })
      setup.once('spawn', () => {
        setup.unref()
        app.quit()
      })
      return
    }
    app.quit()
  })
})

app.on('window-all-closed', () => {
  app.quit()
})
