import { SpeechCache, audioKey, transcriptKey } from './speech-cache'
import { outputDuration, parseSpeechSegments } from '@shared/pauses'
import { createHash, randomUUID } from 'node:crypto'
import {
  accessSync,
  createReadStream,
  constants as fsConstants,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { constants as osConstants, setPriority, tmpdir } from 'node:os'
import { publishShort, shortSuffix } from './short-output'
import { basename, dirname, extname, join } from 'node:path'
import { spawn, execFile, type ChildProcess } from 'node:child_process'
import {
  isCaptionLanguage,
  type AudioTrackInfo,
  type CaptionDocument,
  type CaptionLanguage,
  type ClipMetadata,
  type EngineCapabilities,
  type ExportRequest,
  type ExportResult,
  type ImportedClip,
  type JobProgress,
  type SpeechRequest,
  type TranscribeRequest,
  type VideoEncoderId
} from '@shared/types'
import {
  buildExportArgs,
  CAPTION_RENDERER_CRASH_MESSAGE,
  buildProxyArgs,
  buildCopyProxyArgs,
  PROXY_FPS,
  previewStemFlags,
  formatEncoderLabel,
  getFallbackEncoders,
  isRecoverableEncoderError,
  type CaptionOverlaySpec
} from '@shared/ffmpeg-args'
import {
  PROXY_CACHE_MAX_BYTES,
  isTransientRenameError,
  selectProxyFilesToEvict,
  type CachedFileEntry
} from '@shared/proxy-cache'
import {
  COPY_BYTE_LIMIT,
  hasSeekableCadence,
  previewCopyTiming,
  type CopyTiming,
  type PreviewStream
} from './preview-copy'
import { parsePictureDuration } from './thumbnail-cache'
import { OUTPUT_WIDTH } from '@shared/layout'
import {
  classifyObsAudioTracks,
  computeCrossCorrelationSnr,
  decodePcm16Wav,
  type PairwiseCorrelation
} from '@shared/audio-analysis'
import { parseWhisperJsonBytes } from '@shared/captions'
import { isGpuRelatedWhisperError } from '@shared/whisper-devices'
import { detectEngineCapabilities, resolveBundledFfmpegBinary } from './ffmpeg-locator'
import {
  WHISPER_MODELS,
  getModelFilePath,
  getVadModelFilePath,
  getWhisperModelsDir,
  listInstalledModels,
  resolveBundledWhisperPaths
} from './whisper-locator'
import {
  invalidateCapabilitiesCache,
  readCachedCapabilities,
  writeCachedCapabilities
} from './capabilities-cache'

type EngineRequest =
  | {
      id: string
      type: 'capabilities'
      refresh?: boolean | 'models'
      resourcesPath?: string
      userDataPath?: string
    }
  | {
      id: string
      type: 'import'
      jobId: string
      filePath: string
      resourcesPath?: string
      userDataPath?: string
    }
  | {
      id: string
      type: 'detect-speech'
      jobId: string
      request: SpeechRequest
      resourcesPath?: string
      userDataPath?: string
    }
  | {
      id: string
      type: 'transcribe'
      jobId: string
      request: TranscribeRequest
      resourcesPath?: string
      userDataPath?: string
    }
  | {
      id: string
      type: 'export'
      jobId: string
      request: ExportRequest
      captionOverlay?: CaptionOverlaySpec
      captionTotalFrames?: number
      encoderOverride?: VideoEncoderId
      resourcesPath?: string
      userDataPath?: string
    }
  | {
      id: string
      type: 'thumb'
      jobId: string
      filePath: string
      resourcesPath?: string
      userDataPath?: string
    }
  | { id: string; type: 'open-clip'; clipId: string | null }
  | { id: string; type: 'invalidate-capabilities'; userDataPath?: string }
  | { id: string; type: 'cancel'; jobId: string }
  | { id: string; type: 'fail-job'; jobId: string; reason: string }
  | { id: string; type: 'shutdown' }

interface ProbedClip extends ClipMetadata {
  copyTiming?: CopyTiming
}

interface FfprobeStream extends PreviewStream {
  index: number
  codec_type?: string
  channels?: number
  sample_rate?: string
  tags?: { title?: string; language?: string }
}

interface FfprobeOutput {
  streams?: FfprobeStream[]
  format?: { duration?: string }
}

interface UtilityPortLike {
  start: () => void
  close: () => void
  postMessage: (msg: unknown) => void
  on(event: 'message', listener: (ev: { data: unknown }) => void): void
  on(event: 'close', listener: () => void): void
}

let cachedCaps: EngineCapabilities | null = null
let activeImportJobId: string | null = null
const activeChildren = new Map<string, ChildProcess>()
const activeCaptionPorts = new Map<string, UtilityPortLike>()
const cancelledJobs = new Set<string>()
/** Jobs stopped on purpose: whatever error the dying process produced is reported as CANCELLED */
const stoppedJobs = new Set<string>()
/** Library pictures: run below normal priority so they never slow down the clip being edited */
const lowPriorityJobs = new Set<string>()
/** Cache file prefix (clip id) of the clip open in the editor, whose files must not be evicted */
let openClipId: string | null = null

function trackChild(key: string, child: ChildProcess): void {
  activeChildren.set(key, child)
  const rootId = key.split(':')[0]
  if (cancelledJobs.has(rootId)) {
    child.kill('SIGKILL')
    return
  }
  if (lowPriorityJobs.has(rootId) && child.pid) {
    try {
      setPriority(child.pid, osConstants.priority.PRIORITY_BELOW_NORMAL)
    } catch {
      // Already exited
    }
  }
}

/** execFile that cancelling the job also kills. */
function execFileTracked(
  key: string,
  file: string,
  args: string[],
  options: { cwd?: string; timeout: number; maxBuffer: number }
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { ...options, encoding: 'utf8' }, (err, stdout, stderr) => {
      activeChildren.delete(key)
      if (err) reject(err)
      else resolve({ stdout, stderr })
    })
    trackChild(key, child)
  })
}
/** Jobs stopped because something broke (not by the user), with the message to show instead of "cancelled" */
const jobFailureReasons = new Map<string, string>()

/** Partial export files being written, by job (deleted on shutdown, and reserved as output names) */
const activeExportParts = new Map<string, string>()

async function unlinkWithRetry(filePath: string, attempts = 5): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    try {
      if (!existsSync(filePath)) return
      unlinkSync(filePath)
      return
    } catch {
      // Windows may hold the handle for a moment after FFmpeg is killed
      await new Promise((r) => setTimeout(r, 120))
    }
  }
}

function waitForChildExit(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  return new Promise((resolvePromise) => {
    child.once('close', () => resolvePromise())
    child.once('error', () => resolvePromise())
  })
}

/** Stops every child process, waits for them to release files, then deletes partial exports. */
async function shutdownGracefully(): Promise<void> {
  const children = Array.from(activeChildren.values())
  killAllChildren()
  await Promise.race([
    Promise.all(children.map(waitForChildExit)),
    new Promise((r) => setTimeout(r, 2500))
  ])
  for (const part of activeExportParts.values()) {
    await unlinkWithRetry(part)
  }
  activeExportParts.clear()
}

function failJob(jobId: string, reason: string): void {
  jobFailureReasons.set(jobId, reason)
  killJobProcesses(jobId)
}

function safeUnlink(filePath: string): void {
  try {
    if (existsSync(filePath)) unlinkSync(filePath)
  } catch {
    // Best-effort cleanup
  }
}

function touchFileMtime(filePath: string): void {
  try {
    const now = new Date()
    utimesSync(filePath, now, now)
  } catch {
    // Best-effort LRU timestamp bump
  }
}

async function renameWithRetry(
  src: string,
  dst: string,
  maxAttempts = 6,
  baseDelayMs = 80
): Promise<void> {
  let lastErr: unknown
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      renameSync(src, dst)
      return
    } catch (err) {
      lastErr = err
      if (!isTransientRenameError(err) || attempt === maxAttempts) {
        throw err
      }
      const delay = Math.min(800, baseDelayMs * Math.pow(2, attempt - 1))
      await new Promise((r) => setTimeout(r, delay))
    }
  }
  throw lastErr
}

function pruneProxyCache(proxyDir: string, protectPaths: Set<string>): void {
  try {
    if (!existsSync(proxyDir)) return
    const entries: CachedFileEntry[] = []
    for (const name of readdirSync(proxyDir)) {
      const full = join(proxyDir, name)
      try {
        const st = statSync(full)
        if (!st.isFile()) continue
        // The open clip's proxy and audio stems all start with its id
        if (openClipId && name.startsWith(openClipId)) protectPaths.add(full)
        entries.push({
          path: full,
          sizeBytes: st.size,
          mtimeMs: st.mtimeMs,
          isPartFile: name.includes('.part.')
        })
      } catch {
        // Ignore files disappearing concurrently
      }
    }
    const victims = selectProxyFilesToEvict(entries, PROXY_CACHE_MAX_BYTES, protectPaths)
    for (const victim of victims) {
      safeUnlink(victim)
    }
  } catch {
    // Cache cleanup is strictly best-effort
  }
}

function killJobProcesses(jobId: string): void {
  cancelledJobs.add(jobId)
  const port = activeCaptionPorts.get(jobId)
  if (port) {
    try {
      port.postMessage({ type: 'abort' })
      port.close()
    } catch {
      // Ignore
    }
    activeCaptionPorts.delete(jobId)
  }

  for (const [key, child] of activeChildren) {
    if (key === jobId || key.startsWith(`${jobId}:`)) {
      try {
        child.kill('SIGKILL')
      } catch {
        // Ignore already exited
      }
      activeChildren.delete(key)
    }
  }
}

function killAllChildren(): void {
  for (const [jobId] of activeCaptionPorts) {
    killJobProcesses(jobId)
  }
  for (const [key, child] of activeChildren) {
    const rootId = key.split(':')[0]
    cancelledJobs.add(rootId)
    try {
      child.kill('SIGKILL')
    } catch {
      // Ignore already exited
    }
    activeChildren.delete(key)
  }
}

process.on('SIGTERM', () => {
  killAllChildren()
  process.exit(0)
})
process.on('SIGINT', () => {
  killAllChildren()
  process.exit(0)
})

function post(msg: unknown): void {
  if (process.parentPort) {
    process.parentPort.postMessage(msg)
  }
}

function sendProgress(progress: JobProgress): void {
  post({ type: 'progress', progress })
}

let capsDetection: Promise<EngineCapabilities> | null = null

/** Single-flight capability detection so startup, import, and export never probe FFmpeg in parallel. */
function detectCapabilitiesOnce(resourcesPath?: string, userDataPath?: string): Promise<EngineCapabilities> {
  if (!capsDetection) {
    capsDetection = detectEngineCapabilities(resourcesPath, userDataPath)
      .then((caps) => {
        cachedCaps = caps
        writeCachedCapabilities(userDataPath, caps)
        return caps
      })
      .finally(() => {
        capsDetection = null
      })
  }
  return capsDetection
}

function capsNeedRedetect(caps: EngineCapabilities | null): boolean {
  // Never keep a result that came from a check that could not finish (e.g. antivirus scanning
  // fresh binaries on first launch): re-run it on the next request instead of blocking the session.
  return !caps || !caps.ffmpegFound || caps.lgplStatus === 'unknown' || Boolean(caps.encoderProbeIncomplete)
}

function withFreshModelList(caps: EngineCapabilities, userDataPath?: string, resourcesPath?: string): EngineCapabilities {
  const modelsDir = userDataPath ? getWhisperModelsDir(userDataPath) : undefined
  const { installedModels, vadModelInstalled } = listInstalledModels(modelsDir, resourcesPath)
  return {
    ...caps,
    installedModels,
    vadModelInstalled
  }
}

async function ensureCapabilities(
  resourcesPath?: string,
  userDataPath?: string,
  refresh: boolean | 'models' = false
): Promise<EngineCapabilities> {
  if (refresh === true) {
    cachedCaps = null
    invalidateCapabilitiesCache(userDataPath)
    return detectCapabilitiesOnce(resourcesPath, userDataPath)
  }
  if (!cachedCaps && userDataPath) {
    const whisperPaths = resolveBundledWhisperPaths(resourcesPath)
    const diskCached = readCachedCapabilities(userDataPath, {
      ffmpegPath: resolveBundledFfmpegBinary('ffmpeg', resourcesPath),
      ffprobePath: resolveBundledFfmpegBinary('ffprobe', resourcesPath),
      whisperPath: whisperPaths.whisperPath,
      vadCliPath: whisperPaths.vadCliPath
    })
    if (diskCached) {
      cachedCaps = withFreshModelList(diskCached, userDataPath, resourcesPath)
      return cachedCaps
    }
  }
  if (capsNeedRedetect(cachedCaps)) {
    return detectCapabilitiesOnce(resourcesPath, userDataPath)
  }
  if (refresh === 'models') {
    if (!cachedCaps!.whisperFound) {
      return detectCapabilitiesOnce(resourcesPath, userDataPath)
    }
    cachedCaps = withFreshModelList(cachedCaps!, userDataPath, resourcesPath)
  }
  return cachedCaps!
}

/**
 * Throws a plain-language error when FFmpeg can't be used. `resourcesPath` is only set in the
 * installed app, so developers still see the `npm run` setup hint while end users never do.
 */
function assertUsableFfmpeg(
  caps: EngineCapabilities,
  action: 'import' | 'export' | 'analyze speech',
  resourcesPath?: string
): asserts caps is EngineCapabilities & { ffmpegPath: string; ffprobePath: string } {
  if (!caps.ffmpegFound || !caps.ffmpegPath || !caps.ffprobePath) {
    throw new Error(
      resourcesPath
        ? 'The media engine (FFmpeg) is missing from this installation. Reinstall Clip2Short to restore it.'
        : 'FFmpeg is not installed yet (dev build). Run `npm run fetch:ffmpeg` to download the LGPL build.'
    )
  }
  if (caps.lgplStatus === 'unknown') {
    throw new Error(
      `Clip2Short couldn't finish checking its media engine, so it can't ${action} yet. This usually means antivirus software is still scanning it after install. Wait a few seconds and try again.`
    )
  }
  if (caps.lgplStatus === 'gpl' || !caps.lgplVerified) {
    throw new Error(
      `The installed FFmpeg build includes GPL or non-free components, which Clip2Short can't use. Reinstall Clip2Short to restore the bundled LGPL build before you ${action}.`
    )
  }
}

function parseFrameRate(rate?: string): number {
  if (!rate || rate === '0/0') return 30
  const [numStr, denStr] = rate.split('/')
  const num = Number(numStr)
  const den = Number(denStr ?? '1')
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0 || num <= 0) return 30
  return Math.max(10, Math.min(240, num / den))
}

function parseOptionalNumber(val?: string): number | undefined {
  if (!val) return undefined
  const num = Number(val)
  return Number.isFinite(num) ? num : undefined
}

async function probeClip(
  ffprobePath: string,
  filePath: string,
  jobId: string,
  bytes = 0
): Promise<ProbedClip> {
  const { stdout } = await execFileTracked(
    `${jobId}:probe`,
    ffprobePath,
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { timeout: 15000, maxBuffer: 4 * 1024 * 1024 }
  )
  const data = JSON.parse(stdout) as FfprobeOutput
  const streams = data.streams ?? []
  const video = streams.find((s) => s.codec_type === 'video')
  if (!video || !video.width || !video.height) {
    throw new Error('No readable video stream found in this file.')
  }

  const audioTracks: AudioTrackInfo[] = streams
    .filter((s) => s.codec_type === 'audio')
    .map((s, idx) => ({
      streamIndex: s.index,
      audioIndex: idx,
      codec: s.codec_name ?? 'unknown',
      channels: s.channels ?? 2,
      sampleRate: Number(s.sample_rate ?? '48000') || 48000,
      title: s.tags?.title?.trim() || `Audio Track ${idx + 1}`,
      startTimeSec: parseOptionalNumber(s.start_time)
    }))

  const durationSec = Number(data.format?.duration ?? '0') || 0
  const fps = parseFrameRate(video.avg_frame_rate !== '0/0' ? video.avg_frame_rate : video.r_frame_rate)
  const isHdr = video.color_transfer === 'smpte2084' || video.color_transfer === 'arib-std-b67'

  return {
    filePath,
    fileName: basename(filePath),
    width: video.width,
    height: video.height,
    fps,
    durationSec,
    videoCodec: video.codec_name ?? 'unknown',
    isHdr,
    audioTracks,
    copyTiming: previewCopyTiming(video, bytes),
    videoStartTimeSec: parseOptionalNumber(video.start_time)
  }
}

async function readWaveform(path: string, durationSec: number): Promise<number[]> {
  if (!statSync(path).size) return []
  // Use the video clock even when an audio track ends early.
  const samples = Math.max(1, Math.round(durationSec * 4000))
  // Keep one peak per 60 fps frame for up to an hour, then cap memory per track.
  const buckets = Math.min(samples, 216000, Math.max(240, Math.ceil(durationSec * 60)))
  const peaks = new Array<number>(buckets).fill(0)
  let offset = 0
  let max = 0.001
  // Each chunk starts on a 16-bit sample boundary.
  for await (const chunk of createReadStream(path, { highWaterMark: 65536 })) {
    if (offset >= samples) break
    for (let i = 0; i + 1 < chunk.length && offset < samples; i += 2, offset++) {
      const bucket = Math.floor(offset * buckets / samples)
      const value = Math.abs(chunk.readInt16LE(i)) / 32768
      if (value > peaks[bucket]) peaks[bucket] = value
      if (value > max) max = value
    }
  }
  return peaks.map((value) => Math.max(0.06, Math.round(value / max * 1000) / 1000))
}

function runAudioPass(jobId: string, ffmpeg: string, input: string, outputs: string[]): Promise<void> {
  const key = jobId + ':prevaudio'
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-i', input, ...outputs],
      { stdio: 'ignore' })
    trackChild(key, proc)
    proc.on('error', reject)
    proc.on('close', (code) => {
      activeChildren.delete(key)
      if (code === 0) resolve()
      else reject(new Error('Preview audio extraction failed'))
    })
  })
}

async function prepareImportAudio(
  jobId: string, caps: EngineCapabilities, metadata: ClipMetadata, proxyDir: string,
  hash: string, cached: CachedAudioMeta | null, vadModelPath: string | null
) {
  const tracks = metadata.audioTracks
  const multi = tracks.length > 1
  const duration = Math.min(45, Math.max(2, metadata.durationSec || 30))
  const waveformsByTrack: Record<number, number[]> = cached?.waveformsByTrack ?? {}
  if (!tracks.length) waveformsByTrack[0] = Array.from({ length: 240 }, () => 0.08)
  const wavs = new Map<number, string>()
  const nonce = randomUUID()
  const plan = tracks.map((track, i) => {
    const stem = join(proxyDir, `${hash}_a${i}.m4a`)
    const temp = `${stem}.${nonce}.part`
    const missing = multi && !existsSync(stem)
    if (multi && !missing) touchFileMtime(stem)
    const wave = !cached ? temp + '.pcm' : undefined
    const wav = !cached && multi && i < 4 ? temp + '.wav' : undefined
    if (wav) wavs.set(i, wav)
    return { track, stem, part: temp + '.m4a', missing, wave, wav }
  })
  const paths = multi ? plan.map((item) => item.stem) : []
  function outputsFor(item: typeof plan[number], allowCopy: boolean): string[] {
    const { track, part, missing, wave, wav } = item
    const map = ['-map', `0:a:${track.audioIndex}`]
    const args: string[] = []
    if (missing) args.push(...map, ...previewStemFlags(track, allowCopy), '-movflags', '+faststart', part)
    if (wave) args.push(...map, '-af', 'aresample=async=1:first_pts=0',
      '-ac', '1', '-ar', '4000', '-f', 's16le', wave)
    if (wav) {
      args.push(...map, '-t', duration.toFixed(3), '-af', 'aresample=async=1:first_pts=0',
        '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav)
    }
    return args
  }

  function cleanup(item: typeof plan[number]): void {
    if (item.wave) safeUnlink(item.wave)
    if (item.wav) safeUnlink(item.wav)
    if (item.missing) safeUnlink(item.part)
  }

  try {
    const outputs = plan.flatMap((item) => outputsFor(item, true))
    if (outputs.length) {
      try {
        await runAudioPass(jobId, caps.ffmpegPath!, metadata.filePath, outputs)
      } catch {
        // Retry each track separately so a bad stream cannot spoil the others.
        for (const item of plan) {
          if (cancelledJobs.has(jobId)) break
          cleanup(item)
          const retry = outputsFor(item, false)
          if (retry.length) {
            await runAudioPass(jobId, caps.ffmpegPath!, metadata.filePath, retry)
              .catch(() => cleanup(item))
          }
        }
      }
    }
    if (cancelledJobs.has(jobId)) throw new Error('CANCELLED')
    await Promise.all(plan.map(async ({ track, wave, missing, part, stem }) => {
      if (missing && existsSync(part) && statSync(part).size > 0) {
        await renameWithRetry(part, stem).catch(() => safeUnlink(part))
      }
      if (wave) waveformsByTrack[track.audioIndex] = await readWaveform(wave, metadata.durationSec).catch(() => [])
    }))
    const urls = multi && paths.every((path) => existsSync(path))
      ? Object.fromEntries(paths.map((path, i) => [i, `media://proxy/${encodeURIComponent(path)}`]))
      : undefined
    const analysis = cached
      ? {
          usedSileroVad: cached.usedSileroVad,
          audioAnalysis: cached.audioAnalysis,
          recommendedCaptionAudioIndex: cached.recommendedCaptionAudioIndex,
          recommendedAudioMix: cached.recommendedAudioMix
        }
      : await analyzeMultiTrackAudio({ jobId, caps, metadata, vadModelPath, wavs, duration })
    return { waveformsByTrack, stemResult: { paths, urls }, analysis }
  } finally {
    plan.forEach(cleanup)
  }
}

const speechCache = new SpeechCache()

async function extractTrackMonoWav(params: {
  jobKey: string
  ffmpegPath: string
  filePath: string
  audioIndex: number
  outWavPath: string
  startSec?: number
  durationSec?: number
}): Promise<void> {
  const { jobKey, ffmpegPath, filePath, audioIndex, outWavPath, startSec, durationSec } = params
  const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error']
  if (typeof startSec === 'number' && startSec > 0) {
    args.push('-ss', startSec.toFixed(3))
  }
  if (typeof durationSec === 'number' && durationSec > 0) {
    args.push('-t', durationSec.toFixed(3))
  }
  args.push(
    '-i',
    filePath,
    '-vn',
    '-map',
    `0:a:${audioIndex}`,
    '-af',
    'aresample=async=1:first_pts=0',
    '-ac',
    '1',
    '-ar',
    '16000',
    '-c:a',
    'pcm_s16le',
    outWavPath
  )

  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] })
    trackChild(jobKey, proc)
    let stderr = ''
    proc.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8')
      if (stderr.length > 2000) stderr = stderr.slice(-2000)
    })
    proc.on('error', (err) => {
      activeChildren.delete(jobKey)
      reject(err)
    })
    proc.on('close', (code) => {
      activeChildren.delete(jobKey)
      if (code === 0) resolve()
      else reject(new Error(`Audio extraction failed (code ${code}): ${stderr.trim()}`))
    })
  })
}

async function detectSpeechSegments(params: {
  jobKey: string
  vadCliPath: string
  vadModelPath: string
  wavPath: string
  analyzedDurationSec: number
}) {
  const { stdout } = await execFileTracked(
    params.jobKey,
    params.vadCliPath,
    ['-np', '-vm', params.vadModelPath, '-f', params.wavPath, '-vp', '0', '-vsd', '100', '-vspd', '200'],
    {
      cwd: dirname(params.vadCliPath),
      timeout: 15000 + Math.ceil(params.analyzedDurationSec * 100),
      maxBuffer: 8 * 1024 * 1024
    }
  )
  return parseSpeechSegments(stdout)
}

async function handleDetectSpeech(
  jobId: string,
  request: SpeechRequest,
  resourcesPath?: string,
  userDataPath?: string
) {
  const caps = await ensureCapabilities(resourcesPath, userDataPath, 'models')
  assertUsableFfmpeg(caps, 'analyze speech', resourcesPath)
  const { startSec, endSec, filePath, audioIndex } = request
  const durationSec = endSec - startSec
  if (!Number.isFinite(durationSec) || startSec < 0 || durationSec <= 0 ||
      !Number.isInteger(audioIndex) || audioIndex < 0) throw new Error('Invalid speech selection.')
  const vadModelPath = getVadModelFilePath(getWhisperModelsDir(userDataPath), resourcesPath)
  if (!caps.vadCliPath || !existsSync(vadModelPath)) throw new Error('Speech detector unavailable.')
  sendProgress({ jobId, kind: 'speech', stage: 'Reading audio…', percent: 5, etaSec: null })
  const wavPath = join(tmpdir(), 'clip2short-speech-' + randomUUID() + '.wav')
  try {
    // Audio extraction already pads delayed tracks to the start of the selection.
    const key = audioKey(filePath, audioIndex, startSec, durationSec)
    const ffmpegPath = caps.ffmpegPath
    await speechCache.prepareAudio(key, wavPath, () =>
      extractTrackMonoWav({
        jobKey: jobId + ':wav', ffmpegPath, filePath, audioIndex,
        outWavPath: wavPath, startSec, durationSec
      })
    )
    if (cancelledJobs.has(jobId)) throw new Error('CANCELLED')
    sendProgress({ jobId, kind: 'speech', stage: 'Finding speech…', percent: 50, etaSec: null })
    return await detectSpeechSegments({
      jobKey: jobId + ':vad', vadCliPath: caps.vadCliPath, vadModelPath, wavPath,
      analyzedDurationSec: durationSec
    })
  } finally {
    await unlinkWithRetry(wavPath)
    cancelledJobs.delete(jobId)
  }
}

async function analyzeMultiTrackAudio(params: {
  jobId: string
  caps: EngineCapabilities
  metadata: ClipMetadata
  wavs: Map<number, string>
  duration: number
  vadModelPath: string | null
}): Promise<Pick<
  ImportedClip,
  'audioAnalysis' | 'recommendedCaptionAudioIndex' | 'recommendedAudioMix'
> & { usedSileroVad: boolean }> {
  const { jobId, caps, metadata, vadModelPath } = params
  if (metadata.audioTracks.length <= 1 || !caps.ffmpegPath) {
    const single = classifyObsAudioTracks(metadata.audioTracks, {}, [])
    return {
      usedSileroVad: false,
      audioAnalysis: single.analysis,
      recommendedCaptionAudioIndex: single.recommendedCaptionAudioIndex,
      recommendedAudioMix: single.recommendedAudioMix
    }
  }

  const analyzeTracks = metadata.audioTracks.slice(0, 4)
  const analyzeDurationSec = params.duration
  const pcmByIndex = new Map<number, { samples: Float32Array; sampleRate: number }>()
  const speechRatios: Record<number, number> = {}
  const canUseSilero = Boolean(caps.vadCliPath && vadModelPath && existsSync(vadModelPath))

  await Promise.all(
    analyzeTracks.map(async (track) => {
      const wavPath = params.wavs.get(track.audioIndex)
      if (!wavPath || cancelledJobs.has(jobId)) return
      try {
        const wavBytes = readFileSync(wavPath)
        const decoded = decodePcm16Wav(wavBytes)
        pcmByIndex.set(track.audioIndex, decoded)

        if (canUseSilero && caps.vadCliPath && vadModelPath) {
          const ranges = await detectSpeechSegments({
            jobKey: jobId + ':vad' + track.audioIndex,
            vadCliPath: caps.vadCliPath,
            vadModelPath,
            wavPath,
            analyzedDurationSec: analyzeDurationSec
          })
          const seconds = ranges.reduce((sum, r) => sum + (r.endSec - r.startSec), 0)
          speechRatios[track.audioIndex] = Math.min(1, seconds / Math.max(0.5, analyzeDurationSec))
        }
      } catch {
        // A failed scan is unknown. A steady tone can pass simple volume and frequency checks.
      }
    })
  )

  const pairwise: PairwiseCorrelation[] = []
  for (let i = 0; i < analyzeTracks.length; i++) {
    for (let j = i + 1; j < analyzeTracks.length; j++) {
      const idxA = analyzeTracks[i].audioIndex
      const idxB = analyzeTracks[j].audioIndex
      const pcmA = pcmByIndex.get(idxA)
      const pcmB = pcmByIndex.get(idxB)
      if (!pcmA || !pcmB || pcmA.samples.length === 0 || pcmB.samples.length === 0) continue

      const res = computeCrossCorrelationSnr(pcmA.samples, pcmB.samples, pcmA.sampleRate, 50)
      if (res.isContained) {
        pairwise.push({
          masterIndex: idxA,
          stemIndex: idxB,
          peakAbs: res.peakAbs,
          zScore: res.zScore,
          isContained: true
        })
      }
    }
  }

  const complete = analyzeTracks.every((track) => speechRatios[track.audioIndex] !== undefined)
  const classified = classifyObsAudioTracks(metadata.audioTracks, complete ? speechRatios : {}, pairwise)
  return {
    usedSileroVad: complete,
    audioAnalysis: classified.analysis,
    recommendedCaptionAudioIndex: classified.recommendedCaptionAudioIndex,
    recommendedAudioMix: classified.recommendedAudioMix
  }
}

function runFfmpegWithProgress(params: {
  jobId: string
  kind: 'import' | 'export'
  stage: string
  ffmpegPath: string
  args: string[]
  totalDurationSec: number
  captionPort?: UtilityPortLike
  captionOverlay?: CaptionOverlaySpec
  onPercent?: (percent: number) => void
}): Promise<void> {
  const {
    jobId,
    kind,
    stage,
    ffmpegPath,
    args,
    totalDurationSec,
    captionPort,
    captionOverlay,
    onPercent
  } = params
  const startedAt = Date.now()

  const earlyFailure = jobFailureReasons.get(jobId)
  if (earlyFailure) {
    return Promise.reject(new Error(earlyFailure))
  }
  if (cancelledJobs.has(jobId)) {
    return Promise.reject(new Error('CANCELLED'))
  }

  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, args, {
      stdio: [captionPort ? 'pipe' : 'ignore', 'pipe', 'pipe']
    })
    trackChild(jobId, proc)

    let stderrBuf = ''
    let stdoutRemainder = ''
    let settled = false

    let captionWatchdog: NodeJS.Timeout | undefined
    const abortCaptionPort = () => {
      clearInterval(captionWatchdog)
      if (!captionPort) return
      activeCaptionPorts.delete(jobId)
      try {
        captionPort.postMessage({ type: 'abort' })
        captionPort.close()
      } catch {
        // Ignore already closed
      }
    }

    if (captionPort && proc.stdin && captionOverlay) {
      activeCaptionPorts.set(jobId, captionPort)
      const frameByteLength = OUTPUT_WIDTH * captionOverlay.bandHeight * 4
      const emptyFrame = Buffer.alloc(frameByteLength)
      let lastFrameBuf: Buffer = emptyFrame
      let stdinClosed = false
      let writeQueue: Array<{
        type: string
        bytes?: Uint8Array
        buffer?: ArrayBuffer
        message?: string
      }> = []
      let pumpingQueue = false
      let lastResponse = Date.now()
      // Only time out a missing renderer response. Slow encoders can block stdin legitimately.
      captionWatchdog = setInterval(() => {
        if (settled || stdinClosed || cancelledJobs.has(jobId)) {
          clearInterval(captionWatchdog)
        } else if (pumpingQueue || writeQueue.length) {
          lastResponse = Date.now()
        } else if (Date.now() - lastResponse > 30_000) {
          failJob(jobId, CAPTION_RENDERER_CRASH_MESSAGE)
        }
      }, 5000)

      proc.stdin.on('error', () => {
        // EPIPE when FFmpeg finishes or cancels early is expected; never crash utilityProcess
        stdinClosed = true
        abortCaptionPort()
      })

      proc.stdin.on('close', () => {
        stdinClosed = true
      })

      const writeChunkAndReturnCredit = (buf: Buffer): Promise<void> => {
        return new Promise((resolveWrite) => {
          if (stdinClosed || !proc.stdin || proc.stdin.destroyed) {
            resolveWrite()
            return
          }
          const ok = proc.stdin.write(buf)
          if (ok) {
            resolveWrite()
          } else {
            const onDone = () => {
              proc.stdin?.removeListener('drain', onDone)
              proc.stdin?.removeListener('close', onDone)
              proc.stdin?.removeListener('error', onDone)
              resolveWrite()
            }
            proc.stdin.once('drain', onDone)
            proc.stdin.once('close', onDone)
            proc.stdin.once('error', onDone)
          }
        })
      }

      const pumpQueue = async () => {
        if (pumpingQueue) return
        pumpingQueue = true
        try {
          while (writeQueue.length > 0 && !stdinClosed) {
            const msg = writeQueue.shift()!
            if (msg.type === 'ready') {
              captionPort.postMessage({ type: 'credit', count: 8 })
              continue
            }
            if (msg.type === 'error') {
              stdinClosed = true
              try {
                proc.stdin?.end()
              } catch {
                // Ignore
              }
              if (!settled) {
                settled = true
                proc.kill('SIGKILL')
                reject(new Error(msg.message || 'Caption renderer failed'))
              }
              return
            }
            if (msg.type === 'done') {
              stdinClosed = true
              try {
                proc.stdin?.end()
              } catch {
                // Ignore
              }
              return
            }
            if (msg.type === 'empty') {
              await writeChunkAndReturnCredit(emptyFrame)
              if (!stdinClosed) captionPort.postMessage({ type: 'credit', count: 1 })
            } else if (msg.type === 'repeat') {
              await writeChunkAndReturnCredit(lastFrameBuf)
              if (!stdinClosed) captionPort.postMessage({ type: 'credit', count: 1 })
            } else if (msg.type === 'frame' && (msg.bytes || msg.buffer)) {
              const buf = msg.bytes
                ? Buffer.from(msg.bytes.buffer, msg.bytes.byteOffset, msg.bytes.byteLength)
                : Buffer.from(msg.buffer!)
              if (buf.byteLength !== frameByteLength) {
                throw new Error('Caption frame dimensions do not match the export band.')
              }
              lastFrameBuf = buf
              await writeChunkAndReturnCredit(buf)
              if (!stdinClosed) captionPort.postMessage({ type: 'credit', count: 1 })
            }
          }
        } catch (err) {
          stdinClosed = true
          abortCaptionPort()
          if (!settled) {
            settled = true
            try {
              proc.kill('SIGKILL')
            } catch {
              // Ignore
            }
            reject(err instanceof Error ? err : new Error(String(err)))
          }
        } finally {
          pumpingQueue = false
        }
      }

      let rendererSentDone = false
      captionPort.on('message', (ev) => {
        if (stdinClosed) return
        const data = ev.data as {
          type?: string
          bytes?: Uint8Array
          buffer?: ArrayBuffer
          message?: string
        }
        if (!data?.type) return
        lastResponse = Date.now()
        if (data.type === 'done') rendererSentDone = true
        writeQueue.push(
          data as { type: string; bytes?: Uint8Array; buffer?: ArrayBuffer; message?: string }
        )
        void pumpQueue()
      })
      // If the hidden caption window crashes (GPU reset, out of memory), its end of the port closes.
      // Without this, FFmpeg would wait on stdin for caption frames forever.
      captionPort.on('close', () => {
        if (settled || stdinClosed || rendererSentDone || cancelledJobs.has(jobId)) return
        stdinClosed = true
        settled = true
        activeCaptionPorts.delete(jobId)
        try {
          proc.stdin?.end()
        } catch {
          // Ignore
        }
        try {
          proc.kill('SIGKILL')
        } catch {
          // Ignore
        }
        reject(new Error(CAPTION_RENDERER_CRASH_MESSAGE))
      })
      captionPort.start()
    }

    proc.stderr?.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8')
      if (stderrBuf.length > 8000) stderrBuf = stderrBuf.slice(-8000)
    })

    proc.stdout?.on('data', (chunk: Buffer) => {
      stdoutRemainder += chunk.toString('utf8')
      const lines = stdoutRemainder.split(/\r?\n/)
      stdoutRemainder = lines.pop() ?? ''

      for (const line of lines) {
        const trimmed = line.trim()
        if (trimmed.startsWith('out_time_us=')) {
          const us = Number(trimmed.slice('out_time_us='.length))
          if (Number.isFinite(us) && us > 0 && totalDurationSec > 0) {
            const doneSec = us / 1_000_000
            const ratio = Math.max(0, Math.min(0.99, doneSec / totalDurationSec))
            const elapsedSec = (Date.now() - startedAt) / 1000
            const etaSec = ratio > 0.04 ? Math.max(0, (elapsedSec / ratio) * (1 - ratio)) : null
            const pct = Math.round(ratio * 100)
            onPercent?.(pct)
            sendProgress({
              jobId,
              kind,
              stage,
              percent: pct,
              etaSec: etaSec !== null ? Math.round(etaSec) : null
            })
          }
        }
      }
    })

    proc.on('error', (err) => {
      activeChildren.delete(jobId)
      abortCaptionPort()
      if (settled) return
      settled = true
      const failure = jobFailureReasons.get(jobId)
      if (failure) {
        reject(new Error(failure))
      } else if (cancelledJobs.has(jobId)) {
        reject(new Error('CANCELLED'))
      } else {
        reject(err)
      }
    })

    proc.on('close', (code) => {
      activeChildren.delete(jobId)
      abortCaptionPort()
      if (settled) return
      settled = true
      const failure = jobFailureReasons.get(jobId)
      if (failure) {
        reject(new Error(failure))
        return
      }
      if (cancelledJobs.has(jobId)) {
        reject(new Error('CANCELLED'))
        return
      }
      if (code === 0) {
        sendProgress({ jobId, kind, stage, percent: 100, etaSec: 0 })
        resolve()
      } else {
        const tail = stderrBuf.trim().split(/\r?\n/).slice(-4).join(' | ')
        reject(new Error(`FFmpeg exited with code ${code}${tail ? `: ${tail}` : ''}`))
      }
    })
  })
}

const THUMB_TIMEOUT_MS = 10_000

function extractPicture(
  jobId: string, ffmpegPath: string, filePath: string, at: number, width: number, withDuration = false
): Promise<{ jpeg: Buffer; durationSec: number }> {
  const key = `${jobId}:thumb`
  return new Promise((resolve, reject) => {
    let retryAtStart = false
    const child = execFile(
      ffmpegPath,
      [
        '-hide_banner', '-loglevel', withDuration ? 'info' : 'error', '-nostdin',
        ...(withDuration ? ['-threads', '2'] : []),
        '-ss', at.toFixed(3), '-i', filePath, '-frames:v', '1',
        ...(withDuration ? ['-threads', '2'] : []),
        '-vf', `scale=${width}:-2`, '-q:v', '5', '-f', 'mjpeg', 'pipe:1'
      ],
      { encoding: 'buffer', timeout: THUMB_TIMEOUT_MS, maxBuffer: 2_000_000, windowsHide: true },
      (err, stdout, stderr) => {
        activeChildren.delete(key)
        if (retryAtStart || (withDuration && at > 0 && !stdout.length && !err?.killed)) {
          resolve({ jpeg: Buffer.alloc(0), durationSec: 0 })
        } else if (err || cancelledJobs.has(jobId)) reject(err ?? new Error('CANCELLED'))
        else resolve({ jpeg: stdout, durationSec: withDuration ? parsePictureDuration(stderr.toString()) : 0 })
      }
    )
    trackChild(key, child)
    if (withDuration && at > 0) {
      // Avoid decoding to the end of a short clip when we already know the seek will miss.
      let partial = ''
      const checkDuration = (chunk: Buffer): void => {
        const lines = partial + chunk.toString()
        const end = lines.lastIndexOf('\n') + 1
        partial = lines.slice(end).slice(-128)
        const duration = parsePictureDuration(lines.slice(0, end))
        if (!duration) return
        child.stderr?.off('data', checkDuration)
        if (duration <= at) {
          retryAtStart = true
          child.kill()
        }
      }
      child.stderr?.on('data', checkDuration)
    }
  })
}

/** Read the duration from the same FFmpeg run that produces the picture. */
async function handleThumb(
  jobId: string,
  filePath: string,
  resourcesPath?: string,
  userDataPath?: string
): Promise<{ durationSec: number; jpeg: Uint8Array }> {
  lowPriorityJobs.add(jobId)
  try {
    const caps = await ensureCapabilities(resourcesPath, userDataPath)
    assertUsableFfmpeg(caps, 'import', resourcesPath)
    const pictureAt = (at: number) => extractPicture(jobId, caps.ffmpegPath!, filePath, at, 320, true)
    let picture = await pictureAt(2)
    if (cancelledJobs.has(jobId)) throw new Error('CANCELLED')
    if (!picture.jpeg.length) {
      picture = await pictureAt(0)
    }
    if (!picture.jpeg.length) throw new Error('No picture')
    return picture
  } finally {
    lowPriorityJobs.delete(jobId)
    cancelledJobs.delete(jobId)
  }
}

interface CachedProbeMeta {
  version: 1
  filePath: string
  size: number
  mtimeMs: number
  metadata: ProbedClip
}

interface CachedAudioMeta {
  version: 4
  trackCount: number
  usedSileroVad: boolean
  waveformsByTrack: Record<number, number[]>
  audioAnalysis?: ImportedClip['audioAnalysis']
  recommendedCaptionAudioIndex?: number
  recommendedAudioMix?: ImportedClip['recommendedAudioMix']
}

const probeMetaMemCache = new Map<string, ProbedClip>()
const MAX_PROBE_MEM_CACHE = 64

function writeJsonAtomicBestEffort(targetPath: string, payload: unknown): void {
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`
  try {
    writeFileSync(tmpPath, JSON.stringify(payload), 'utf8')
    renameSync(tmpPath, targetPath)
  } catch {
    safeUnlink(tmpPath)
  }
}

function readCachedProbeMeta(
  probeMetaPath: string,
  filePath: string,
  size: number,
  mtimeMs: number
): ProbedClip | null {
  if (!existsSync(probeMetaPath)) return null
  try {
    const parsed = JSON.parse(readFileSync(probeMetaPath, 'utf8')) as Partial<CachedProbeMeta>
    if (
      parsed.version !== 1 ||
      parsed.filePath !== filePath ||
      parsed.size !== size ||
      parsed.mtimeMs !== mtimeMs ||
      !parsed.metadata ||
      typeof parsed.metadata.width !== 'number' ||
      typeof parsed.metadata.height !== 'number' ||
      !Array.isArray(parsed.metadata.audioTracks)
    ) {
      return null
    }
    touchFileMtime(probeMetaPath)
    return parsed.metadata
  } catch {
    return null
  }
}

function readCachedAudioMeta(
  audioMetaPath: string,
  trackCount: number,
  canUseSilero: boolean
): CachedAudioMeta | null {
  if (!existsSync(audioMetaPath)) return null
  try {
    const parsed = JSON.parse(readFileSync(audioMetaPath, 'utf8')) as Partial<CachedAudioMeta>
    if (
      parsed.version !== 4 ||
      parsed.trackCount !== trackCount ||
      !parsed.waveformsByTrack ||
      typeof parsed.waveformsByTrack !== 'object'
    ) {
      return null
    }
    if (trackCount > 1 && canUseSilero !== parsed.usedSileroVad) {
      return null
    }
    if (trackCount > 0) {
      for (let i = 0; i < trackCount; i++) {
        const peaks = parsed.waveformsByTrack[i]
        if (!Array.isArray(peaks) || peaks.length === 0) return null
      }
    }
    touchFileMtime(audioMetaPath)
    return parsed as CachedAudioMeta
  } catch {
    return null
  }
}

async function handleImport(
  jobId: string,
  filePath: string,
  resourcesPath?: string,
  userDataPath?: string
): Promise<ImportedClip> {
  // Single-flight latest-wins: immediately kill any superseded in-flight import so rapid clip swaps never pile up
  if (activeImportJobId && activeImportJobId !== jobId) {
    stoppedJobs.add(activeImportJobId)
    killJobProcesses(activeImportJobId)
  }
  activeImportJobId = jobId
  let audio: ReturnType<typeof prepareImportAudio> | undefined

  try {
    const caps = await ensureCapabilities(resourcesPath, userDataPath)
    if (cancelledJobs.has(jobId)) {
      throw new Error('CANCELLED')
    }
    assertUsableFfmpeg(caps, 'import', resourcesPath)
    const encoderCandidates = getFallbackEncoders(caps.selectedEncoder, caps.availableEncoders)

    const fileStat = statSync(filePath)
    const proxyDir = join(tmpdir(), 'clip2short-proxies')
    if (!existsSync(proxyDir)) mkdirSync(proxyDir, { recursive: true })

    const statKey = `${filePath}:${fileStat.size}:${fileStat.mtimeMs}`
    const statHash = createHash('sha1').update(statKey).digest('hex').slice(0, 14)
    const probeMetaPath = join(proxyDir, `${statHash}.probe.json`)

    let metadata = probeMetaMemCache.get(statKey) ?? readCachedProbeMeta(probeMetaPath, filePath, fileStat.size, fileStat.mtimeMs)
    if (!metadata) {
      sendProgress({ jobId, kind: 'import', stage: 'Inspecting clip…', percent: 8, etaSec: null })
      metadata = await probeClip(caps.ffprobePath, filePath, jobId, fileStat.size)
      if (cancelledJobs.has(jobId)) {
        throw new Error('CANCELLED')
      }
      writeJsonAtomicBestEffort(probeMetaPath, {
        version: 1,
        filePath,
        size: fileStat.size,
        mtimeMs: fileStat.mtimeMs,
        metadata
      } satisfies CachedProbeMeta)
    }
    if (probeMetaMemCache.size >= MAX_PROBE_MEM_CACHE) {
      const oldestKey = probeMetaMemCache.keys().next().value
      if (oldestKey) probeMetaMemCache.delete(oldestKey)
    }
    probeMetaMemCache.set(statKey, metadata)

    const hash = createHash('sha1')
      .update(`${filePath}:${fileStat.size}:${fileStat.mtimeMs}:${metadata.isHdr ? 'hdr' : 'sdr'}`)
      .digest('hex')
      .slice(0, 14)

    const encodedPath = join(proxyDir, `${hash}.mp4`)
    const copyPath = join(proxyDir, `${hash}.copy.mp4`)
    let proxyPath = existsSync(copyPath) ? copyPath : encodedPath
    const partPath = join(proxyDir, `${hash}.${jobId.slice(0, 6)}.part.mp4`)
    const audioMetaPath = join(proxyDir, `${hash}.audio.json`)

    const allTracks = metadata.audioTracks
    const vadModelPath = userDataPath ? getVadModelFilePath(getWhisperModelsDir(userDataPath), resourcesPath) : null
    const canUseSilero = Boolean(caps.vadCliPath && vadModelPath && existsSync(vadModelPath))
    const cachedAudio = readCachedAudioMeta(audioMetaPath, allTracks.length, canUseSilero)

    const protectPaths = new Set<string>([proxyPath, probeMetaPath, audioMetaPath])
    audio = prepareImportAudio(jobId, caps, metadata, proxyDir, hash, cachedAudio, vadModelPath)
    // The video pass can fail before it reaches the audio handoff.
    void audio.catch(() => {})

    if (!existsSync(proxyPath)) {
      let lastErr: unknown = null
      let built = false
      const posterMetadata = metadata
      const at = Math.max(0, metadata.durationSec - 180)
      void extractPicture(jobId, caps.ffmpegPath, filePath, at, 960).then(({ jpeg }) => {
        if (!jpeg.length || built || activeImportJobId !== jobId || cancelledJobs.has(jobId)) return
        sendProgress({
          jobId, kind: 'import', stage: 'Preparing smooth preview…', percent: 8, etaSec: null,
          poster: { id: hash, metadata: posterMetadata, jpegBase64: jpeg.toString('base64') }
        })
      }).catch(() => {})
      if (metadata.copyTiming) {
        try {
          const { stdout } = await execFileTracked(
            `${jobId}:packets`, caps.ffprobePath,
            ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts,duration,flags',
              '-of', 'csv=p=0', filePath],
            { timeout: 5000, maxBuffer: 8 * 1024 * 1024 }
          )
          if (hasSeekableCadence(stdout, metadata.copyTiming)) {
            await runFfmpegWithProgress({
              jobId, kind: 'import', stage: 'Preparing smooth preview…',
              ffmpegPath: caps.ffmpegPath,
              args: buildCopyProxyArgs(filePath, partPath, allTracks.length > 0),
              totalDurationSec: Math.max(1, metadata.durationSec)
            })
            if (cancelledJobs.has(jobId)) throw new Error('CANCELLED')
            const bytes = statSync(partPath).size
            if (bytes === 0 || bytes >= COPY_BYTE_LIMIT) throw new Error('Preview copy outside size limit')
            await renameWithRetry(partPath, copyPath)
            proxyPath = copyPath
            protectPaths.add(copyPath)
            built = true
          }
        } catch {
          safeUnlink(partPath)
          if (cancelledJobs.has(jobId)) throw new Error('CANCELLED')
          // A failed packet check or copy says nothing about encoder availability.
        }
      }
      for (let idx = 0; !built && idx < encoderCandidates.length; idx++) {
        const enc = encoderCandidates[idx]
        if (cancelledJobs.has(jobId)) {
          throw new Error('CANCELLED')
        }
        const stage =
          idx === 0
            ? 'Preparing smooth preview…'
            : `Retrying preview (${formatEncoderLabel(enc)})…`
        const proxyArgs = buildProxyArgs({
          inputPath: filePath,
          outputPath: partPath,
          encoder: enc,
          hasAudio: metadata.audioTracks.length > 0,
          isHdr: metadata.isHdr
        })
        let attemptMaxPercent = 0
        try {
          await runFfmpegWithProgress({
            jobId,
            kind: 'import',
            stage,
            ffmpegPath: caps.ffmpegPath,
            args: proxyArgs,
            totalDurationSec: Math.max(1, metadata.durationSec),
            onPercent: (p) => {
              if (p > attemptMaxPercent) attemptMaxPercent = p
            }
          })
          if (cancelledJobs.has(jobId)) {
            safeUnlink(partPath)
            throw new Error('CANCELLED')
          }
          await renameWithRetry(partPath, proxyPath)
          built = true
          break
        } catch (err) {
          safeUnlink(partPath)
          lastErr = err
          const msg = err instanceof Error ? err.message : String(err)
          if (
            cancelledJobs.has(jobId) ||
            msg.includes('CANCELLED') ||
            !isRecoverableEncoderError(msg, attemptMaxPercent) ||
            idx === encoderCandidates.length - 1
          ) {
            throw err
          }
          // Encoder failed at runtime (e.g. driver update): drop cached capabilities so next launch re-probes
          cachedCaps = null
          invalidateCapabilitiesCache(userDataPath)
        }
      }
      if (!built && lastErr) throw lastErr
    } else {
      touchFileMtime(proxyPath)
      if (!cancelledJobs.has(jobId)) {
        sendProgress({ jobId, kind: 'import', stage: 'Loaded cached preview', percent: 100, etaSec: 0 })
      }
    }

    if (cancelledJobs.has(jobId)) {
      throw new Error('CANCELLED')
    }

    const { waveformsByTrack, stemResult, analysis } = await audio

    if (cancelledJobs.has(jobId)) {
      throw new Error('CANCELLED')
    }

    if (!cachedAudio) {
      const hasAllWaveforms =
        allTracks.length === 0 ||
        allTracks.every((t) => Array.isArray(waveformsByTrack[t.audioIndex]) && waveformsByTrack[t.audioIndex].length > 0)
      if (hasAllWaveforms) {
        writeJsonAtomicBestEffort(audioMetaPath, {
          version: 4,
          trackCount: allTracks.length,
          usedSileroVad: analysis.usedSileroVad,
          waveformsByTrack,
          audioAnalysis: analysis.audioAnalysis,
          recommendedCaptionAudioIndex: analysis.recommendedCaptionAudioIndex,
          recommendedAudioMix: analysis.recommendedAudioMix
        } satisfies CachedAudioMeta)
      }
    }

    for (const p of stemResult.paths) protectPaths.add(p)
    pruneProxyCache(proxyDir, protectPaths)

    const defaultWave =
      waveformsByTrack[metadata.audioTracks[0]?.audioIndex ?? 0] ??
      Object.values(waveformsByTrack)[0] ??
      Array.from({ length: 240 }, () => 0.08)
    const proxyUrl = `media://proxy/${encodeURIComponent(proxyPath)}`

    return {
      id: hash,
      metadata,
      proxyPath,
      proxyUrl,
      proxyFps: proxyPath === copyPath ? metadata.fps : PROXY_FPS,
      waveform: defaultWave,
      waveformsByTrack,
      previewAudioUrls: stemResult.urls,
      ...analysis
    }
  } catch (error) {
    if (audio) {
      killJobProcesses(jobId)
      await audio.catch(() => {})
    }
    throw error
  } finally {
    if (activeImportJobId === jobId) {
      activeImportJobId = null
    }
    cancelledJobs.delete(jobId)
  }
}

const WHISPER_GPU_INACTIVITY_TIMEOUT_MS = 45_000

function runWhisperCli(params: {
  jobId: string
  whisperPath: string
  args: string[]
  env?: NodeJS.ProcessEnv
  stageLabel?: string
  requireVulkanGpu?: boolean
  inactivityTimeoutMs?: number
}): Promise<void> {
  const {
    jobId,
    whisperPath,
    args,
    env,
    stageLabel = 'Transcribing speech…',
    requireVulkanGpu = false,
    inactivityTimeoutMs
  } = params
  if (cancelledJobs.has(jobId)) {
    return Promise.reject(new Error('CANCELLED'))
  }

  return new Promise((resolve, reject) => {
    const startedAt = Date.now()
    const proc = spawn(whisperPath, args, {
      cwd: dirname(whisperPath),
      env: env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    trackChild(jobId, proc)

    let stderrBuf = ''
    let settled = false
    let gpuAbortReason: string | null = null
    let sawVulkanInit = false
    let watchdogTimer: NodeJS.Timeout | null = null

    const clearWatchdog = () => {
      if (watchdogTimer) {
        clearTimeout(watchdogTimer)
        watchdogTimer = null
      }
    }

    const abortForGpuIssue = (reason: string) => {
      if (gpuAbortReason || settled) return
      gpuAbortReason = reason
      clearWatchdog()
      try {
        proc.kill('SIGKILL')
      } catch {
        // Ignore already exited
      }
    }

    const resetWatchdog = () => {
      if (!inactivityTimeoutMs || settled) return
      clearWatchdog()
      watchdogTimer = setTimeout(() => {
        abortForGpuIssue(
          `VULKAN_TIMEOUT: GPU transcription stalled with no progress for ${Math.round(inactivityTimeoutMs / 1000)}s`
        )
      }, inactivityTimeoutMs)
    }

    resetWatchdog()

    const handleOutput = (chunk: Buffer) => {
      resetWatchdog()
      const text = chunk.toString('utf8')
      stderrBuf += text
      if (stderrBuf.length > 8000) stderrBuf = stderrBuf.slice(-8000)

      if (requireVulkanGpu) {
        if (/using Vulkan\d*\s+backend/i.test(stderrBuf)) {
          sawVulkanInit = true
        }
        if (/whisper_backend_init_gpu:\s*no gpu found/i.test(stderrBuf)) {
          abortForGpuIssue('VULKAN_NO_GPU_FOUND: selected Vulkan GPU index is no longer available')
          return
        }
      }

      const matches = text.matchAll(/progress\s*=\s*(\d{1,3})\s*%/gi)
      for (const m of matches) {
        const pct = Math.max(5, Math.min(99, Number(m[1])))
        const elapsedSec = (Date.now() - startedAt) / 1000
        const ratio = pct / 100
        const etaSec = ratio > 0.08 ? Math.max(0, Math.round((elapsedSec / ratio) * (1 - ratio))) : null
        sendProgress({
          jobId,
          kind: 'transcribe',
          stage: stageLabel,
          percent: pct,
          etaSec
        })
      }
    }

    proc.stdout.on('data', handleOutput)
    proc.stderr.on('data', handleOutput)

    proc.on('error', (err) => {
      clearWatchdog()
      activeChildren.delete(jobId)
      if (settled) return
      settled = true
      if (cancelledJobs.has(jobId)) reject(new Error('CANCELLED'))
      else reject(err)
    })

    proc.on('close', (code) => {
      clearWatchdog()
      activeChildren.delete(jobId)
      if (settled) return
      settled = true
      if (cancelledJobs.has(jobId)) {
        reject(new Error('CANCELLED'))
        return
      }
      if (gpuAbortReason) {
        reject(new Error(gpuAbortReason))
        return
      }
      if (code === 0) {
        if (requireVulkanGpu && !sawVulkanInit) {
          reject(new Error('VULKAN_NO_GPU_FOUND: Vulkan backend did not initialize during transcription'))
          return
        }
        resolve()
      } else {
        const tail = stderrBuf.trim().split(/\r?\n/).slice(-4).join(' | ')
        reject(new Error(`whisper-cli exited with code ${code}${tail ? `: ${tail}` : ''}`))
      }
    })
  })
}

async function handleTranscribe(
  jobId: string,
  request: TranscribeRequest,
  resourcesPath?: string,
  userDataPath?: string
): Promise<CaptionDocument> {
  const caps = await ensureCapabilities(resourcesPath, userDataPath, 'models')
  if (!caps.ffmpegFound || !caps.ffmpegPath) {
    throw new Error(
      resourcesPath
        ? 'The media engine (FFmpeg) is missing from this installation. Reinstall Clip2Short to restore it.'
        : 'FFmpeg is not installed yet (dev build). Run `npm run fetch:ffmpeg` first.'
    )
  }
  if (!caps.whisperFound || !caps.whisperPath) {
    throw new Error(
      resourcesPath
        ? 'The speech engine (whisper.cpp) is missing from this installation. Reinstall Clip2Short to restore auto-captions.'
        : 'Whisper engine is not installed yet (dev build). Run `npm run fetch:whisper` first.'
    )
  }
  const language: CaptionLanguage = isCaptionLanguage(request.language) ? request.language : 'auto'

  const modelsDir = getWhisperModelsDir(userDataPath)
  const modelPath = getModelFilePath(modelsDir, request.modelId)
  if (!existsSync(modelPath)) {
    throw new Error(`Whisper model ${request.modelId} is not installed yet.`)
  }

  const workDir = join(tmpdir(), 'clip2short-whisper')
  if (!existsSync(workDir)) mkdirSync(workDir, { recursive: true })
  const token = `${jobId.slice(0, 10)}_${Date.now()}`
  const wavPath = join(workDir, `${token}.wav`)
  const outPrefix = join(workDir, `${token}_out`)
  const outJsonPath = `${outPrefix}.json`

  // Transcribe full clip when <= 90s; for longer clips, transcribe trimmed range +/- 5s padding
  let startSec = 0
  let extractDur = Math.max(0.5, request.durationSec)
  if (request.durationSec > 90 && request.trimRange) {
    startSec = Math.max(0, request.trimRange.startSec - 5)
    const endSec = Math.min(request.durationSec, request.trimRange.endSec + 5)
    extractDur = Math.max(1, endSec - startSec)
  }

  const streamStartDiff =
    typeof request.audioStartTimeSec === 'number' && typeof request.videoStartTimeSec === 'number'
      ? request.audioStartTimeSec - request.videoStartTimeSec
      : 0
  const safeStreamShift =
    Number.isFinite(streamStartDiff) && Math.abs(streamStartDiff) < 5 ? streamStartDiff : 0

  try {
    if (cancelledJobs.has(jobId)) throw new Error('CANCELLED')
    const durationSec = startSec > 0 || request.durationSec > 90 ? extractDur : undefined
    const audio = audioKey(request.filePath, request.audioIndex, startSec, durationSec)
    const key = transcriptKey(
      audio, request, safeStreamShift, modelPath, caps.whisperPath,
      caps.whisperBackend, caps.whisperDeviceIndex
    )
    const cached = speechCache.get(key)
    if (cached) return cached
    let usedFallback = false
    sendProgress({
      jobId,
      kind: 'transcribe',
      stage: 'Extracting speech track…',
      percent: 4,
      etaSec: null
    })

    const ffmpegPath = caps.ffmpegPath
    await speechCache.prepareAudio(audio, wavPath, () =>
      extractTrackMonoWav({
        jobKey: jobId + ':wav',
        ffmpegPath,
        filePath: request.filePath,
        audioIndex: request.audioIndex,
        outWavPath: wavPath,
        startSec,
        durationSec
      })
    )

    if (cancelledJobs.has(jobId)) {
      throw new Error('CANCELLED')
    }

    const dtwPreset = WHISPER_MODELS[request.modelId].dtwPreset
    const baseArgs = [
      '-m',
      modelPath,
      '-f',
      wavPath,
      '-l',
      language,
      '-nfa',
      '--dtw',
      dtwPreset,
      '-oj',
      '-ojf',
      '-of',
      outPrefix,
      '-pp'
    ]

    sendProgress({
      jobId,
      kind: 'transcribe',
      stage: 'Transcribing speech…',
      percent: 10,
      etaSec: null
    })

    if (caps.whisperBackend === 'vulkan') {
      const vulkanArgs =
        typeof caps.whisperDeviceIndex === 'number'
          ? [...baseArgs, '-dev', String(caps.whisperDeviceIndex)]
          : baseArgs
      try {
        await runWhisperCli({
          jobId,
          whisperPath: caps.whisperPath,
          args: vulkanArgs,
          stageLabel: 'Transcribing on GPU…',
          requireVulkanGpu: true,
          inactivityTimeoutMs: WHISPER_GPU_INACTIVITY_TIMEOUT_MS
        })
      } catch (vulkanErr) {
        if (cancelledJobs.has(jobId)) throw new Error('CANCELLED')
        const vkMsg = vulkanErr instanceof Error ? vulkanErr.message : String(vulkanErr)
        if (!isGpuRelatedWhisperError(vkMsg)) {
          throw vulkanErr
        }
        // Invalidate cached GPU capabilities if the device index disappeared so future runs re-probe
        if (/VULKAN_NO_GPU_FOUND/i.test(vkMsg)) {
          cachedCaps = null
          invalidateCapabilitiesCache(userDataPath)
        }
        // A CPU result must never populate the GPU cache.
        usedFallback = true
        safeUnlink(outJsonPath)
        sendProgress({
          jobId,
          kind: 'transcribe',
          stage: 'GPU unavailable — retrying on CPU…',
          percent: 12,
          etaSec: null
        })
        try {
          await runWhisperCli({
            jobId,
            whisperPath: caps.whisperPath,
            args: [...baseArgs, '-ng'],
            stageLabel: 'Transcribing on CPU…'
          })
        } catch (cpuErr) {
          const cpuMsg = cpuErr instanceof Error ? cpuErr.message : String(cpuErr)
          throw new Error(`CPU fallback failed after Vulkan error (${vkMsg}): ${cpuMsg}`)
        }
      }
    } else {
      await runWhisperCli({
        jobId,
        whisperPath: caps.whisperPath,
        args: [...baseArgs, '-ng'],
        stageLabel: 'Transcribing speech…'
      })
    }

    if (!existsSync(outJsonPath)) {
      throw new Error('Whisper completed without producing a transcript file.')
    }

    const rawLatin1 = readFileSync(outJsonPath, 'latin1')
    const { words, detectedLanguage } = parseWhisperJsonBytes(
      rawLatin1,
      request.durationSec,
      startSec + safeStreamShift
    )

    sendProgress({
      jobId,
      kind: 'transcribe',
      stage: 'Captions ready',
      percent: 100,
      etaSec: 0
    })

    const doc: CaptionDocument = {
      clipId: request.clipId,
      language: language === 'auto' ? detectedLanguage : language,
      modelId: request.modelId,
      audioIndex: request.audioIndex,
      transcribedRange: {
        startSec,
        endSec: Math.min(request.durationSec, startSec + extractDur)
      },
      words
    }
    if (!usedFallback && !cancelledJobs.has(jobId)) speechCache.remember(key, doc)
    return doc
  } finally {
    cancelledJobs.delete(jobId)
    safeUnlink(wavPath)
    safeUnlink(outJsonPath)
  }
}

function buildDefaultOutputPath(sourcePath: string, outputDir?: string, name?: string): string {
  const trimmedDir = outputDir?.trim()
  let dir = dirname(sourcePath)
  if (trimmedDir) {
    try {
      if (!existsSync(trimmedDir)) {
        throw new Error('Folder does not exist')
      }
      accessSync(trimmedDir, fsConstants.W_OK)
      dir = trimmedDir
    } catch {
      throw new Error(
        `Export folder unavailable ("${trimmedDir}"). Choose another folder or reset Export Folder in Advanced Export.`
      )
    }
  }
  const ext = extname(sourcePath)
  const stem = basename(sourcePath, ext) + shortSuffix(name)
  let candidate = join(dir, `${stem}.mp4`)
  let counter = 2
  // Also skip names another running export is about to write
  const reserved = new Set(Array.from(activeExportParts.values(), (p) => p.toLowerCase()))
  while (existsSync(candidate) || existsSync(`${candidate}.part.mp4`) || reserved.has(`${candidate}.part.mp4`.toLowerCase())) {
    candidate = join(dir, `${stem}_${counter}.mp4`)
    counter++
  }
  return candidate
}

async function handleExport(
  jobId: string,
  request: ExportRequest,
  resourcesPath?: string,
  userDataPath?: string,
  captionOverlay?: CaptionOverlaySpec,
  captionPort?: UtilityPortLike,
  encoderOverride?: VideoEncoderId
): Promise<ExportResult> {
  const caps = await ensureCapabilities(resourcesPath, userDataPath)
  assertUsableFfmpeg(caps, 'export', resourcesPath)
  const encoder: VideoEncoderId = encoderOverride ?? caps.selectedEncoder ?? 'h264_mf'
  const outputPath =
    (!request.shortName && request.settings.outputPath) ||
    buildDefaultOutputPath(request.clip.filePath, request.settings.outputDir, request.shortName)
  const partOutput = `${outputPath}.part.mp4`

  const startedAt = Date.now()
  const args = buildExportArgs({
    clip: request.clip,
    layout: request.layout,
    trim: request.trim,
    audioMix: request.audioMix,
    settings: request.settings,
    encoder,
    outputPath: partOutput,
    captionOverlay
  })

  activeExportParts.set(jobId, partOutput)
  let graphFile: string | undefined
  try {
    // Many cuts can exceed the Windows command line limit.
    const graph = args.indexOf('-filter_complex')
    if (graph >= 0 && args[graph + 1].length > 16000) {
      graphFile = join(tmpdir(), 'clip2short-filter-' + randomUUID() + '.txt')
      writeFileSync(graphFile, args[graph + 1])
      args.splice(graph, 2, '-/filter_complex', graphFile)
    }
    await runFfmpegWithProgress({
      jobId,
      kind: 'export',
      stage: captionOverlay ? 'Encoding Short with captions…' : 'Encoding 1080×1920 Short…',
      ffmpegPath: caps.ffmpegPath,
      args,
      totalDurationSec: Math.max(0.5, outputDuration(request.trim)),
      captionPort,
      captionOverlay
    })
    if (cancelledJobs.has(jobId)) throw new Error('CANCELLED')
    if (request.shortName) {
      await publishShort(partOutput, outputPath)
      await unlinkWithRetry(partOutput)
    } else {
      await renameWithRetry(partOutput, outputPath)
    }
  } catch (err) {
    await unlinkWithRetry(partOutput)
    throw err
  } finally {
    if (graphFile) await unlinkWithRetry(graphFile)
    activeExportParts.delete(jobId)
    cancelledJobs.delete(jobId)
    jobFailureReasons.delete(jobId)
  }

  const stats = statSync(outputPath)
  return {
    outputPath,
    durationMs: Date.now() - startedAt,
    sizeBytes: stats.size,
    encoderUsed: encoder
  }
}

process.on('disconnect', () => {
  killAllChildren()
  process.exit(0)
})
process.on('exit', () => {
  killAllChildren()
})

if (process.parentPort) {
  process.parentPort.on('message', async (event) => {
    const msg = event.data as EngineRequest
    const transferredPort = (event.ports?.[0] as unknown as UtilityPortLike | undefined) ?? undefined

    if (msg.type === 'shutdown') {
      // Wait for FFmpeg to exit and release its files so no `.part.mp4` is left in the user's folder.
      // (Electron 37+ kills a utility process synchronously on process.exit, so clean up first.)
      await shutdownGracefully()
      post({ id: msg.id, ok: true, result: null })
      process.exit(0)
    }

    if (msg.type === 'open-clip') {
      openClipId = msg.clipId
      post({ id: msg.id, ok: true, result: null })
      return
    }

    if (msg.type === 'invalidate-capabilities') {
      cachedCaps = null
      invalidateCapabilitiesCache(msg.userDataPath)
      post({ id: msg.id, ok: true, result: null })
      return
    }

    if (msg.type === 'cancel') {
      stoppedJobs.add(msg.jobId)
      killJobProcesses(msg.jobId)
      post({ id: msg.id, ok: true, result: null })
      return
    }

    if (msg.type === 'fail-job') {
      failJob(msg.jobId, msg.reason)
      post({ id: msg.id, ok: true, result: null })
      return
    }

    try {
      let result: unknown
      if (msg.type === 'capabilities') {
        result = await ensureCapabilities(msg.resourcesPath, msg.userDataPath, msg.refresh)
      } else if (msg.type === 'import') {
        result = await handleImport(
          msg.jobId,
          msg.filePath,
          msg.resourcesPath,
          msg.userDataPath
        )
      } else if (msg.type === 'thumb') {
        result = await handleThumb(msg.jobId, msg.filePath, msg.resourcesPath, msg.userDataPath)
      } else if (msg.type === 'detect-speech') {
        result = await handleDetectSpeech(msg.jobId, msg.request, msg.resourcesPath, msg.userDataPath)
      } else if (msg.type === 'transcribe') {
        result = await handleTranscribe(
          msg.jobId,
          msg.request,
          msg.resourcesPath,
          msg.userDataPath
        )
      } else if (msg.type === 'export') {
        result = await handleExport(
          msg.jobId,
          msg.request,
          msg.resourcesPath,
          msg.userDataPath,
          msg.captionOverlay,
          transferredPort,
          msg.encoderOverride
        )
      }
      post({ id: msg.id, ok: true, result })
    } catch (err) {
      const stopped = 'jobId' in msg && stoppedJobs.has(msg.jobId)
      const message = stopped ? 'CANCELLED' : err instanceof Error ? err.message : String(err)
      post({ id: msg.id, ok: false, error: message })
    } finally {
      if ('jobId' in msg) stoppedJobs.delete(msg.jobId)
    }
  })
}
