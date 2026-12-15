import { expect, it } from 'vitest'
import { getDefaultCaptionStyle } from '@shared/captions'
import { captionSummary, exportName } from './short-export'

it('uses a plain filename for new recordings and keeps older custom names', () => {
  const legacy = { name: 'Short 1', id: 'one', before: [], after: [] }
  expect(exportName()).toBeUndefined()
  expect(exportName(legacy)).toBeUndefined()
  expect(exportName({ ...legacy, name: 'Final turn' })).toBe('Final turn')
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
