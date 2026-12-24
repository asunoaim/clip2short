import { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { isRecoverableEncoderError } from '@shared/ffmpeg-args'
import { assertSameSource, markSource } from '../source-mark'

let root: string
let path: string
const mark = () => markSource(path, statSync(path).size)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'c2s-source-test-'))
  path = join(root, 'replay.mkv')
  writeFileSync(path, Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * 7) % 251)))
  utimesSync(path, 1000, 1000)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('accepts the same recording after its timestamp changes, its header is finalized or it grows', async () => {
  const source = await mark()
  await assertSameSource(path, source)
  utimesSync(path, 2000, 2000)
  await assertSameSource(path, source)
  const bytes = readFileSync(path)
  bytes.write('new length', 40)
  writeFileSync(path, bytes)
  appendFileSync(path, 'more video')
  await assertSameSource(path, source)
})

it('rejects a different recording of the same size and date, a shorter one and a missing one', async () => {
  const source = await mark()
  writeFileSync(path, Buffer.alloc(300_000, 9))
  utimesSync(path, 1000, 1000)
  await expect(assertSameSource(path, source)).rejects.toThrow('SOURCE_CHANGED')
  writeFileSync(path, Buffer.alloc(10, 9))
  await expect(assertSameSource(path, source)).rejects.toThrow('SOURCE_CHANGED')
  rmSync(path)
  await expect(assertSameSource(path, source)).rejects.toThrow('ENOENT')
})

it('does not retry a source problem with another encoder', () => {
  expect(isRecoverableEncoderError('SOURCE_CHANGED: The recording changed after it was opened.', 0)).toBe(false)
  expect(isRecoverableEncoderError('SOURCE_UNREADABLE: The chosen range has no readable video.', 0)).toBe(false)
})
