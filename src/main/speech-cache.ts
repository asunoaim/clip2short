import { statSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import type { CaptionDocument, TranscribeRequest } from '@shared/types'

const MAX_AUDIO_BYTES = 8 * 1024 * 1024
const MAX_TRANSCRIPT_BYTES = 2 * 1024 * 1024

function fileIdentity(path: string): [string, number, number] {
  const { size, mtimeMs } = statSync(path)
  return [path, size, mtimeMs]
}

export function audioKey(filePath: string, audioIndex: number, startSec: number, durationSec?: number) {
  return JSON.stringify([fileIdentity(filePath), audioIndex, startSec, durationSec])
}

export function transcriptKey(
  audio: string,
  request: TranscribeRequest,
  shift: number,
  modelPath: string,
  whisperPath: string,
  backend: string,
  device?: number | null
): string {
  return JSON.stringify([
    audio, request.clipId, request.durationSec, shift, request.modelId, request.language,
    fileIdentity(modelPath), fileIdentity(whisperPath), backend, device
  ])
}

/** The engine keeps one recording in memory. Each CLI job still owns its temporary file. */
export class SpeechCache {
  private audio?: { key: string; data: Buffer }
  private transcripts = new Map<string, string>()

  async prepareAudio(key: string, path: string, extract: () => Promise<void>): Promise<void> {
    if (this.audio?.key === key) {
      await writeFile(path, this.audio.data)
      return
    }
    await extract()
    if (statSync(path).size <= MAX_AUDIO_BYTES) {
      this.audio = { key, data: await readFile(path) }
    }
  }

  get(key: string): CaptionDocument | undefined {
    const json = this.transcripts.get(key)
    return json ? JSON.parse(json) : undefined
  }

  remember(key: string, doc: CaptionDocument): void {
    if (doc.edited) return
    const json = JSON.stringify(doc)
    if (Buffer.byteLength(json) > MAX_TRANSCRIPT_BYTES) return
    this.transcripts.delete(key)
    if (this.transcripts.size >= 4) {
      const oldest = this.transcripts.keys().next().value
      if (oldest !== undefined) this.transcripts.delete(oldest)
    }
    this.transcripts.set(key, json)
  }
}
