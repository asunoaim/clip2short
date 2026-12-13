import { mkdirSync, mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { getVadModelFilePath, listInstalledModels, SILERO_VAD_MODEL } from '../whisper-locator'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

// Stream a few chunks so the download loop is mid-flight when the file write fails
vi.mock('electron', () => ({
  net: {
    fetch: vi.fn(async () => {
      const chunks = [new Uint8Array(64 * 1024), new Uint8Array(64 * 1024), new Uint8Array(64 * 1024)]
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          await new Promise((r) => setTimeout(r, 10))
          const next = chunks.shift()
          if (next) controller.enqueue(next)
          else controller.close()
        }
      })
      return new Response(body, { status: 200, headers: { 'content-length': String(192 * 1024) } })
    })
  }
}))

const { ModelManager } = await import('../model-manager')

type DownloadParams = {
  key: string
  url: string
  destPath: string
  expectedSha256: string
  expectedSizeBytes: number
  stageLabel: string
  jobId: string
  onProgress: () => void
}

function downloadVia(manager: InstanceType<typeof ModelManager>, params: DownloadParams): Promise<void> {
  return (manager as unknown as { downloadVerifiedFile: (p: DownloadParams) => Promise<void> }).downloadVerifiedFile(
    params
  )
}

let workDir = ''
afterEach(() => {
  if (workDir) rmSync(workDir, { recursive: true, force: true })
})

describe('offline speech detection', () => {
  it('uses the bundled detector with an empty profile and falls back to a local download', async () => {
    workDir = mkdtempSync(join(tmpdir(), 'c2s-detector-'))
    const manager = new ModelManager(workDir, workDir)
    const models = manager.getModelsDir()
    const bundled = join(workDir, 'speech', SILERO_VAD_MODEL.fileName)
    expect(listInstalledModels(models, workDir).vadModelInstalled).toBe(false)
    mkdirSync(join(workDir, 'speech'))
    writeFileSync(bundled, 'fixture')
    expect(getVadModelFilePath(models, workDir)).toBe(bundled)
    expect(listInstalledModels(models, workDir)).toEqual({ installedModels: [], vadModelInstalled: true })
    await manager.ensureDetector('offline', () => {})
    expect(existsSync(models)).toBe(false)
    rmSync(bundled)
    mkdirSync(models)
    writeFileSync(join(models, SILERO_VAD_MODEL.fileName), 'local')
    expect(listInstalledModels(models, workDir).vadModelInstalled).toBe(true)
  })
})

describe('ModelManager download error handling', () => {
  it('turns a file-write failure into a rejected download instead of crashing the app', async () => {
    workDir = mkdtempSync(join(tmpdir(), 'c2s-model-test-'))
    const manager = new ModelManager(workDir)
    const modelsDir = manager.getModelsDir()
    mkdirSync(modelsDir, { recursive: true })
    const destPath = join(modelsDir, 'fake-model.bin')
    const jobId = 'abcdef12-test'
    // Make the partial-download path a directory so opening it for writing fails asynchronously
    mkdirSync(`${destPath}.${jobId.slice(0, 8)}.part`)

    const unhandled: unknown[] = []
    const onUncaught = (err: unknown) => unhandled.push(err)
    process.on('uncaughtException', onUncaught)
    try {
      await expect(
        downloadVia(manager, {
          key: 'fake',
          url: 'https://example.invalid/model.bin',
          destPath,
          expectedSha256: '0'.repeat(64),
          expectedSizeBytes: 192 * 1024,
          stageLabel: 'Downloading…',
          jobId,
          onProgress: () => {}
        })
      ).rejects.toThrow()
    } finally {
      process.off('uncaughtException', onUncaught)
    }
    expect(unhandled).toEqual([])
    expect(existsSync(destPath)).toBe(false)
  })

  it('refuses to start a download that cannot fit on the disk, with a plain message', async () => {
    workDir = mkdtempSync(join(tmpdir(), 'c2s-model-test-'))
    const manager = new ModelManager(workDir)
    mkdirSync(manager.getModelsDir(), { recursive: true })
    await expect(
      downloadVia(manager, {
        key: 'huge',
        url: 'https://example.invalid/huge.bin',
        destPath: join(manager.getModelsDir(), 'huge.bin'),
        expectedSha256: '0'.repeat(64),
        expectedSizeBytes: 10 ** 16,
        stageLabel: 'Downloading…',
        jobId: 'huge0001',
        onProgress: () => {}
      })
    ).rejects.toThrow(/Not enough free disk space/)
  })
})
