import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CaptionDocument, TranscribeRequest } from '@shared/types'
import { SpeechCache, audioKey, transcriptKey } from '../speech-cache'

const source: TranscribeRequest = {
  filePath: 'clip.mp4', clipId: 'clip', durationSec: 120, audioIndex: 1,
  modelId: 'small-q5_1', language: 'auto'
}
const doc: CaptionDocument = {
  clipId: 'clip', audioIndex: 1, modelId: 'small-q5_1', language: 'en',
  transcribedRange: { startSec: 5, endSec: 30 },
  words: [{ id: 'one', text: 'finish', startSec: 7, endSec: 8, confidence: 1 }]
}

describe('speech reuse', () => {
  const dirs: string[] = []
  function fixture() {
    const dir = mkdtempSync(join(tmpdir(), 'speech-test-'))
    dirs.push(dir)
    const file = join(dir, 'source')
    writeFileSync(file, 'original')
    return { dir, file }
  }
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it('distinguishes recordings, track, effective range, language, model, shift and backend', () => {
    const { file } = fixture()
    const audio = audioKey(file, 1, 5, 25)
    const key = (request = source, shift = 0, backend = 'cpu', device?: number) =>
      transcriptKey(audio, request, shift, file, file, backend, device)
    const first = key()
    expect(key()).toBe(first)
    expect(key({ ...source, language: 'en' })).not.toBe(first)
    expect(key({ ...source, modelId: 'large-v3-turbo-q5_0' })).not.toBe(first)
    expect(key(source, 0.1)).not.toBe(first)
    expect(key(source, 0, 'vulkan', 0)).not.toBe(key(source, 0, 'vulkan', 1))
    expect(audioKey(file, 0, 5, 25)).not.toBe(audio)
    expect(audioKey(file, 1, 6, 25)).not.toBe(audio)
    expect(audioKey(file, 1, 5, 26)).not.toBe(audio)
    writeFileSync(file, 'replacement')
    expect(audioKey(file, 1, 5, 25)).not.toBe(audio)
    expect(key()).not.toBe(first)
  })

  it('restores audio into a separate job file without re-extracting it', async () => {
    const cache = new SpeechCache()
    const { dir, file } = fixture()
    const extract = vi.fn(async () => writeFileSync(file, 'voice'))
    await cache.prepareAudio('a', file, extract)
    const copy = join(dir, 'second')
    await cache.prepareAudio('a', copy, extract)
    expect(readFileSync(copy, 'utf8')).toBe('voice')
    expect(extract).toHaveBeenCalledTimes(1)
    await cache.prepareAudio('b', file, extract)
    expect(extract).toHaveBeenCalledTimes(2)
  })

  it('keeps bounded copies of machine transcripts and never stores edits', () => {
    const cache = new SpeechCache()
    cache.remember('a', doc)
    const edited = cache.get('a')!
    edited.edited = true
    edited.words[0].text = 'changed'
    cache.remember('a', edited)
    expect(cache.get('a')?.words[0].text).toBe('finish')
    for (const id of ['b', 'c', 'd', 'e']) cache.remember(id, doc)
    expect(cache.get('a')).toBeUndefined()
    expect(cache.get('b')).toEqual(doc)
  })
})
