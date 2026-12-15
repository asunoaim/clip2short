import { createHash } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { net } from 'electron'
import type { JobProgress, WhisperModelId } from '@shared/types'
import { estimateEtaSec, renameWithRetry, safeUnlink } from './fs-utils'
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
    const { key, url, destPath, expectedSha256, expectedSizeBytes, stageLabel, jobId, onProgress } = params

    if (existsSync(destPath)) return

    const existing = this.activeDownloads.get(key)
    if (existing) {
      existing.jobIds.add(jobId)
      return existing.promise
    }

    mkdirSync(this.modelsDir, { recursive: true })

    const controller = new AbortController()
    const partPath = `${destPath}.${jobId.slice(0, 8)}.part`
    const report = (stage: string, percent: number, etaSec: number | null): void =>
      onProgress({ jobId, kind: 'model-download', stage, percent, etaSec })

    const run = (async () => {
      const startedAt = Date.now()
      let lastReportAt = 0
      report(stageLabel, 1, null)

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
        let downloaded = 0

        await pipeline(
          Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>),
          async function* (source) {
            for await (const chunk of source) {
              hash.update(chunk)
              downloaded += chunk.length
              const now = Date.now()
              if (now - lastReportAt >= 150) {
                lastReportAt = now
                const ratio = totalBytes > 0 ? Math.min(0.99, downloaded / totalBytes) : 0.5
                report(stageLabel, Math.max(1, Math.round(ratio * 100)), estimateEtaSec(startedAt, ratio))
              }
              yield chunk
            }
          },
          createWriteStream(partPath),
          { signal: controller.signal }
        )

        report('Verifying model integrity…', 99, 0)

        const actualSha = hash.digest('hex').toLowerCase()
        if (actualSha !== expectedSha256.toLowerCase()) {
          throw new Error(
            `Model integrity check failed (expected ${expectedSha256.slice(0, 10)}, got ${actualSha.slice(0, 10)}).`
          )
        }

        await renameWithRetry(partPath, destPath, 6, 120)
        report('Model ready', 100, 0)
      } catch (err) {
        safeUnlink(partPath)
        if (controller.signal.aborted) throw new Error('CANCELLED')
        throw toFriendlyDownloadError(err, expectedSizeBytes)
      }
    })()

    this.activeDownloads.set(key, { promise: run, controller, jobIds: new Set([jobId]) })
    try {
      await run
    } finally {
      this.activeDownloads.delete(key)
    }
  }

  async ensureDetector(jobId: string, onProgress: (progress: JobProgress) => void): Promise<void> {
    await this.downloadVerifiedFile({
      key: 'silero-vad',
      url: SILERO_VAD_MODEL.url,
      destPath: getVadModelFilePath(this.modelsDir, this.resourcesPath),
      expectedSha256: SILERO_VAD_MODEL.sha256,
      expectedSizeBytes: SILERO_VAD_MODEL.sizeBytes,
      stageLabel: 'Downloading speech detector…',
      jobId,
      onProgress
    })
  }

  /** Downloads the requested Whisper model (plus Silero VAD if missing) with SHA-256 verification. */
  async ensureModel(
    modelId: WhisperModelId,
    jobId: string,
    onProgress: (progress: JobProgress) => void
  ): Promise<void> {
    const spec = WHISPER_MODELS[modelId]
    if (!spec) throw new Error(`Unknown Whisper model: ${modelId}`)

    await this.ensureDetector(jobId, onProgress)
    await this.downloadVerifiedFile({
      key: modelId,
      url: spec.url,
      destPath: getModelFilePath(this.modelsDir, modelId),
      expectedSha256: spec.sha256,
      expectedSizeBytes: spec.sizeBytes,
      stageLabel: `Downloading ${spec.label} model…`,
      jobId,
      onProgress
    })
  }
}
