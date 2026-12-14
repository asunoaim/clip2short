import { expect, it, vi } from 'vitest'
import type { ExportRequest, ExportResult } from '@shared/types'
import { getDefaultCaptionStyle } from '@shared/captions'
import { batchProgress, captionSummary, exportName, ShortQueue, type RowStatus } from './short-queue'

it('keeps a custom name even with one Short and omits the untouched single default', () => {
  expect(exportName('Final turn', false)).toBe('Final turn')
  expect(exportName('Short 1', false)).toBeUndefined()
  expect(exportName('Short 1', true)).toBe('Short 1')
})

const request = (shortName: string) => ({ shortName }) as ExportRequest
const result = { outputPath: 'saved.mp4' } as ExportResult

it('freezes requests, skips cancelled rows, ignores late progress and retries one item', async () => {
  const events = new Map<string, RowStatus>()
  let reject!: (error: Error) => void
  const api = {
    exportShort: vi.fn(async (_request: ExportRequest, _job: string) => result)
      .mockImplementationOnce(() => new Promise((_, fail) => { reject = fail })),
    cancelJob: vi.fn(async () => reject(new Error('CANCELLED')))
  }
  const queue = new ShortQueue(api, (id, status) => events.set(id, status))
  const rows = new Map(['one', 'two', 'three'].map(id => [id, request(id)]))
  const batch = queue.run(rows)
  rows.get('three')!.shortName = 'changed'
  expect(api.exportShort).toHaveBeenCalledTimes(1)
  const job = api.exportShort.mock.calls[0][1]
  queue.progress(job, 42)
  expect(events.get('one')).toEqual({ state: 'Encoding', percent: 42 })
  queue.cancel('two')
  queue.cancel('one')
  queue.progress(job, 60)
  expect(events.get('one')?.state).toBe('Cancelling')
  expect(await batch).toBe(false)
  expect(api.cancelJob).toHaveBeenCalledExactlyOnceWith(job)
  expect(events.get('one')?.state).toBe('Cancelled')
  expect(events.get('two')?.state).toBe('Cancelled')
  expect(events.get('three')?.state).toBe('Saved')
  expect(await queue.run(new Map([['one', request('one')]]))).toBe(true)
  expect(api.exportShort.mock.calls.map(([r]) => r.shortName)).toEqual(['one', 'three', 'one'])
  expect(api.exportShort.mock.calls[2][1]).not.toBe(job)
})

it('continues past an error and reports it on the failed row', async () => {
  const update = vi.fn()
  const queue = new ShortQueue({
    exportShort: vi.fn().mockRejectedValueOnce(new Error('Drive full')).mockResolvedValue(result),
    cancelJob: async () => {}
  }, update)
  expect(await queue.run(new Map([['a', request('a')], ['b', request('b')]]))).toBe(false)
  expect(update).toHaveBeenCalledWith('a', { state: 'Failed', message: 'Drive full' })
  expect(update).toHaveBeenLastCalledWith('b', { state: 'Saved', path: result.outputPath })
})

it('reports a finished file if cancellation arrives after the file was saved', async () => {
  const update = vi.fn()
  const queue = new ShortQueue({
    exportShort: async () => result,
    cancelJob: async () => {}
  }, update)
  const batch = queue.run(new Map([['a', request('a')]]))
  queue.cancel('a')
  expect(await batch).toBe(true)
  expect(update).toHaveBeenLastCalledWith('a', { state: 'Saved', path: result.outputPath })
})

it('counts only words retained in the exported caption cues', () => {
  const word = { id: 'a', text: 'turn', startSec: 1, endSec: 2, confidence: 1 }
  const captions = {
    clipId: 'clip', language: 'en', audioIndex: 0, modelId: 'small-q5_1' as const,
    transcribedRange: { startSec: 0, endSec: 10 }, words: [word]
  }
  const edit = { captions, captionStyle: getDefaultCaptionStyle('full'), trim: captions.transcribedRange }
  const none = 'No caption words in range'
  expect(captionSummary(edit, true)).toBe('Captions on')
  expect(captionSummary({ ...edit, trim: { startSec: 1.995, endSec: 10 } }, true)).toBe(none)
  const pauses = { cuts: [{ startSec: 0, endSec: 3 }], audioIndex: 0, paddingSec: 0 }
  expect(captionSummary({ ...edit, trim: { ...edit.trim, pauses } }, true)).toBe(none)
  expect(captionSummary({ ...edit, captions: { ...captions, words: [{ ...word, deleted: true }] } }, true)).toBe(none)
})

it('reports just this batch when cancelled or saved Shorts remain in the list', () => {
  const items = ['one', 'two', 'three'].map(id => ({ id, name: id }))
  const status: Record<string, RowStatus> = {
    one: { state: 'Cancelling' }, two: { state: 'Cancelled' }, three: { state: 'Waiting' },
    old: { state: 'Saved', path: 'old.mp4' }
  }
  expect(batchProgress(items, status)).toMatchObject({
    active: items[0], saved: 0, waiting: 1, cancelling: true
  })
  status.three = { state: 'Saved', path: 'three.mp4' }
  status.one = { state: 'Encoding', percent: 40 }
  expect(batchProgress(items.slice(0, 1), status)).toMatchObject({
    active: items[0], saved: 0, waiting: 0, cancelling: false
  })
})
