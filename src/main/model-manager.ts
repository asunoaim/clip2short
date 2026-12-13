import { createHash } from 'node:crypto'
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  renameSync,
  unlinkSync,
  type WriteStream
} from 'node:fs'
import { statfs } from 'node:fs/promises'
import { net } from 'electron'
import type { JobProgress, WhisperModelId } from '@shared/types'
import {
  SILERO_VAD_MODEL,
  WHISPER_MODELS,
  getModelFilePath,
  getVadModelFilePath,
  getWhisperModelsDir
} from './whisper-locator'

interface ActiveDownload {
  promise: Promise<void>
  controller: AbortController
  jobIds: Set<string>
}

function safeUnlink(path: string): void {
  try {
    if (existsSync(path)) unlinkSync(path)
  } catch {
    // Best-effort cleanup
  }
}

function formatMegabytes(bytes: number): string {
  return `${Math.ceil(bytes / (1024 * 1024)).toLocaleString('en-US')} MB`
}

/** Refuses to start a download that can't fit, instead of failing halfway through. */
async function assertFreeSpace(dir: string, neededBytes: number): Promise<void> {
  let freeBytes: number
  try {
    const stats = await statfs(dir)
    freeBytes = Number(stats.bavail) * Number(stats.bsize)
  } catch {
    return // Can't measure (unusual drive type): let the download try and report real errors
  }
  const margin = 64 * 1024 * 1024
  if (Number.isFinite(freeBytes) && freeBytes < neededBytes + margin) {
    throw new Error(
      `Not enough free disk space to download this speech model. It needs about ${formatMegabytes(neededBytes + margin)} free, but only ${formatMegabytes(freeBytes)} is available.`
    )
  }
}

function toFriendlyDownloadError(err: unknown, neededBytes: number): Error {
  const code = (err as NodeJS.ErrnoException | null)?.code
  if (code === 'ENOSPC') {
    return new Error(
      `The disk filled up while downloading the speech model. Free up at least ${formatMegabytes(neededBytes)} and try again.`
    )
  }
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
    return new Error(
      'Clip2Short could not write the speech model to its app data folder. Check that the folder is not read-only or blocked by security software, then try again.'
    )
  }
  return err instanceof Error ? err : new Error(String(err))
}

function closeQuietly(stream: WriteStream): Promise<void> {
  if (stream.closed) return Promise.resolve()
  return new Promise((resolvePromise) => {
    const timer = setTimeout(resolvePromise, 2000)
    stream.once('close', () => {
      clearTimeout(timer)
      resolvePromise()
    })
    stream.destroy()
  })
}

async function renameWithWindowsRetry(from: string, to: string, maxAttempts = 6): Promise<void> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      renameSync(from, to)
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if ((code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 120 * attempt))
        continue
      }
      throw err
    }
  }
}

export class ModelManager {
  private readonly modelsDir: string
  private readonly activeDownloads = new Map<string, ActiveDownload>()

  constructor(userDataPath: string, private readonly resourcesPath?: string) {
    this.modelsDir = getWhisperModelsDir(userDataPath)
  }

  getModelsDir(): string {
    return this.modelsDir
  }

  cancelByJobId(jobId: string): boolean {
    let cancelled = false
    for (const active of this.activeDownloads.values()) {
      if (active.jobIds.has(jobId)) {
        active.controller.abort()
        cancelled = true
      }
    }
    return cancelled
  }

  private async downloadVerifiedFile(params: {
    key: string
    url: string
    destPath: string
    expectedSha256: string
    expectedSizeBytes: number
    stageLabel: string
    jobId: string
    onProgress: (progress: JobProgress) => void
  }): Promise<void> {
    const { key, url, destPath, expectedSha256, expectedSizeBytes, stageLabel, jobId, onProgress } =
      params

    if (existsSync(destPath)) {
      return
    }

    const existing = this.activeDownloads.get(key)
    if (existing) {
      existing.jobIds.add(jobId)
      return existing.promise
    }

    if (!existsSync(this.modelsDir)) {
      mkdirSync(this.modelsDir, { recursive: true })
    }

    const controller = new AbortController()
    const partPath = `${destPath}.${jobId.slice(0, 8)}.part`

    const run = (async () => {
      const startedAt = Date.now()
      let lastReportAt = 0

      onProgress({
        jobId,
        kind: 'model-download',
        stage: stageLabel,
        percent: 1,
        etaSec: null
      })

      let out: WriteStream | null = null
      try {
        await assertFreeSpace(this.modelsDir, expectedSizeBytes)

        const response = await net.fetch(url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'Clip2Short/0.1' }
        })
        if (!response.ok || !response.body) {
          throw new Error(`Model download failed (HTTP ${response.status})`)
        }

        const totalBytes = Number(response.headers.get('content-length') ?? 0) || expectedSizeBytes
        const hash = createHash('sha256')
        const writer = createWriteStream(partPath)
        out = writer
        // A permanent listener: without it, a write failure (disk full, folder not writable) that
        // happens while we're waiting on the network is an unhandled 'error' event, which Node
        // turns into an uncaught exception that takes down the whole app.
        let writeError: Error | null = null
        writer.on('error', (err) => {
          writeError = err
        })
        const reader = response.body.getReader()
        let downloaded = 0

        try {
          while (true) {
            if (writeError) throw writeError
            const { done, value } = await reader.read()
            if (done) break
            if (!value) continue

            const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength)
            hash.update(buf)
            downloaded += buf.length

            if (writeError) throw writeError
            if (!writer.write(buf)) {
              // Wait for the disk to catch up, but give up if the stream fails or closes
              // (a broken stream never emits 'drain' again).
              await new Promise<void>((resolveWrite, rejectWrite) => {
                const closedError = () => writeError ?? new Error('Model file stopped accepting data.')
                if (writeError || writer.destroyed) {
                  rejectWrite(closedError())
                  return
                }
                const cleanup = () => {
                  writer.off('drain', onDrain)
                  writer.off('error', onError)
                  writer.off('close', onClose)
                }
                const onDrain = () => {
                  cleanup()
                  resolveWrite()
                }
                const onError = (err: Error) => {
                  cleanup()
                  rejectWrite(err)
                }
                const onClose = () => {
                  cleanup()
                  rejectWrite(closedError())
                }
                writer.once('drain', onDrain)
                writer.once('error', onError)
                writer.once('close', onClose)
              })
            }

            const now = Date.now()
            if (now - lastReportAt >= 150) {
              lastReportAt = now
              const ratio = totalBytes > 0 ? Math.min(0.99, downloaded / totalBytes) : 0.5
              const elapsedSec = (now - startedAt) / 1000
              const etaSec =
                ratio > 0.03 ? Math.max(0, Math.round((elapsedSec / ratio) * (1 - ratio))) : null
              onProgress({
                jobId,
                kind: 'model-download',
                stage: stageLabel,
                percent: Math.max(1, Math.round(ratio * 100)),
                etaSec
              })
            }
          }
        } catch (err) {
          // Stop the download right away instead of letting the network keep streaming
          reader.cancel().catch(() => {})
          throw err
        } finally {
          reader.releaseLock()
        }

        if (writeError) throw writeError
        await new Promise<void>((resolveClose, rejectClose) => {
          writer.once('finish', resolveClose)
          writer.once('error', rejectClose)
          writer.end()
        })
        out = null

        onProgress({
          jobId,
          kind: 'model-download',
          stage: 'Verifying model integrity…',
          percent: 99,
          etaSec: 0
        })

        const actualSha = hash.digest('hex').toLowerCase()
        if (actualSha !== expectedSha256.toLowerCase()) {
          throw new Error(
            `Model integrity check failed (expected ${expectedSha256.slice(0, 10)}, got ${actualSha.slice(0, 10)}).`
          )
        }

        await renameWithWindowsRetry(partPath, destPath)
        onProgress({
          jobId,
          kind: 'model-download',
          stage: 'Model ready',
          percent: 100,
          etaSec: 0
        })
      } catch (err) {
        // Close the file handle before deleting (Windows can't delete a file that's still open)
        if (out) await closeQuietly(out)
        safeUnlink(partPath)
        if (controller.signal.aborted) {
          throw new Error('CANCELLED')
        }
        throw toFriendlyDownloadError(err, expectedSizeBytes)
      }
    })()

    this.activeDownloads.set(key, {
      promise: run,
      controller,
      jobIds: new Set([jobId])
    })

    try {
      await run
    } finally {
      this.activeDownloads.delete(key)
    }
  }

  async ensureDetector(jobId: string, onProgress: (progress: JobProgress) => void): Promise<void> {
    const vadPath = getVadModelFilePath(this.modelsDir, this.resourcesPath)
    if (!existsSync(vadPath)) {
      await this.downloadVerifiedFile({
        key: 'silero-vad',
        url: SILERO_VAD_MODEL.url,
        destPath: vadPath,
        expectedSha256: SILERO_VAD_MODEL.sha256,
        expectedSizeBytes: SILERO_VAD_MODEL.sizeBytes,
        stageLabel: 'Downloading speech detector…',
        jobId,
        onProgress
      })
    }
  }

  /**
   * Downloads the requested Whisper model (plus Silero VAD if missing) with SHA-256 verification.
   */
  async ensureModel(
    modelId: WhisperModelId,
    jobId: string,
    onProgress: (progress: JobProgress) => void
  ): Promise<void> {
    const spec = WHISPER_MODELS[modelId]
    if (!spec) {
      throw new Error(`Unknown Whisper model: ${modelId}`)
    }

    await this.ensureDetector(jobId, onProgress)

    const modelPath = getModelFilePath(this.modelsDir, modelId)
    await this.downloadVerifiedFile({
      key: modelId,
      url: spec.url,
      destPath: modelPath,
      expectedSha256: spec.sha256,
      expectedSizeBytes: spec.sizeBytes,
      stageLabel: `Downloading ${spec.label} model…`,
      jobId,
      onProgress
    })
  }
}
