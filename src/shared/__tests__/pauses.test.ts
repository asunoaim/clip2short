import { describe, expect, it } from 'vitest'
import { groupWordsIntoCues } from '../captions'
import {
  joinPreview,
  overlapsPause,
  outputDuration,
  restorePause,
  speechInSelection,
  parseSpeechSegments,
  pauseCuts,
  retrim,
  skipPause,
  sourceTime,
  validPauseEdit
} from '../pauses'

const range = (startSec: number, endSec: number) => ({ startSec, endSec })
const trim = range(5, 30)
const speech = [range(1, 3), range(13, 14), range(16, 18), range(22, 23)]
const edit = { audioIndex: 1, paddingSec: 1, cuts: pauseCuts(trim, speech, 1) }
const selection = { ...trim, pauses: edit }

describe('shortening pauses', () => {
  it('reads centiseconds once, ignoring the diagnostic copy in seconds', () => {
    const output = [
      'VAD segment 0: start = 1.25, end = 2.50',
      'Speech segment 0: start = 125.00, end = 250.00',
      'Speech segment 1: start = 350.00, end = 375.00'
    ].join('\r\n')
    expect(parseSpeechSegments(output)).toEqual([range(1.25, 2.5), range(3.5, 3.75)])
  })

  it('keeps both outer edges, one second on each side and the entire two-second gap', () => {
    expect(edit.cuts).toEqual([range(9, 17), range(24, 26)])
    expect(outputDuration(selection)).toBe(15)
    expect(pauseCuts(trim, speech, 2)).toEqual([range(10, 16)])
    expect(pauseCuts(trim, speech, 0)).toEqual([range(8, 18), range(19, 21), range(23, 27)])
  })

  it('reuses a scan inside its bounds and flags an extension on either side', () => {
    const scan = { ...trim, speech }
    const inner = range(7, 28)
    const cropped = speechInSelection(scan, inner)!
    expect(cropped).toEqual([range(0, 1), range(11, 12), range(14, 16), range(20, 21)])
    expect(pauseCuts(inner, cropped, 1)).toEqual(edit.cuts)
    expect(speechInSelection(scan, range(9, 15))).toEqual([])
    expect(speechInSelection(scan, range(4, 28))).toBeUndefined()
    expect(speechInSelection(scan, range(7, 31))).toBeUndefined()
  })

  it('previews just one join and bounds the preview by the selection', () => {
    const preview = joinPreview(selection, edit.cuts[0])
    expect(preview.startSec).toBe(7.5)
    expect(skipPause(preview, 9)).toBe(17)
    expect(preview.endSec).toBe(18.5)
    expect(preview.pauses?.cuts).toEqual([edit.cuts[0]])
    expect(joinPreview(range(8.9, 17.1), edit.cuts[0])).toMatchObject(range(8.9, 17.1))
    expect(selection.pauses.cuts).toHaveLength(2)
  })

  it('restores the middle pause and maps its captions onto the shortened output', () => {
    const all = { ...edit, paddingSec: 0, cuts: pauseCuts(trim, speech, 0) }
    const restored = restorePause(all, all.cuts[1])!
    expect(restored.cuts).toEqual([range(8, 18), range(23, 27)])
    expect(overlapsPause(restored.restored![0], range(19.2, 20.8))).toBe(true)
    const result = { ...trim, pauses: restored }
    expect(outputDuration(result)).toBe(11)
    expect(sourceTime(result, 5)).toBe(20)
    const words = [10, 20, 25].map((t) => ({
      ...range(t, t + 0.4), id: String(t), text: 'line', confidence: 1
    }))
    expect(groupWordsIntoCues(words, 3, result).flatMap((cue) => cue.words)).toEqual([words[1]])
    const last = restorePause(restored, restored.cuts[0])!
    expect(restorePause(last, last.cuts[0])).toBeUndefined()
  })

  it('leaves silence, continuous speech and short gaps untouched', () => {
    expect(pauseCuts(trim, [], 0)).toEqual([])
    expect(pauseCuts(trim, [range(0, 25)], 1)).toEqual([])
    expect(pauseCuts(trim, [range(0, 1), range(2.99, 5)], 1)).toEqual([])
  })

  it('only removes complete frames and keeps the requested space', () => {
    const [cut] = pauseCuts(trim, [range(0, 1.01), range(5.99, 8)], 1)
    expect(cut.startSec).toBeCloseTo(7 + 1 / 30)
    expect(cut.endSec).toBeCloseTo(10 - 1 / 30)
  })

  it('maps output frames and playback seeks to the same source boundaries', () => {
    expect(sourceTime(selection, 0)).toBe(5)
    expect(sourceTime(selection, 4 - 1 / 60)).toBeCloseTo(9 - 1 / 60)
    expect(sourceTime(selection, 4)).toBe(skipPause(selection, 9))
    expect(sourceTime(selection, 11)).toBe(skipPause(selection, 24))
    expect(sourceTime(selection, 15)).toBe(30)
    expect(skipPause(selection, 16, 1 / 30)).toBeCloseTo(9 - 1 / 30)
    expect(skipPause(selection, 17)).toBe(17)
  })

  it('keeps complete cuts after trimming and rejects unsafe saved ranges', () => {
    expect(retrim(selection, range(10, 29)).pauses?.cuts).toEqual([range(24, 26)])
    expect(retrim(selection, range(10, 25)).pauses).toBeUndefined()
    expect(validPauseEdit(edit, trim)).toBe(true)
    for (const cuts of [
      [range(8, 8)],
      [range(4, 9)],
      [range(9, 11), range(10, 14)],
      [range(10, 12), range(7, 9)],
      [range(7.001, 12)],
      [range(7, 31)]
    ]) {
      expect(validPauseEdit({ ...edit, cuts }, trim)).toBe(false)
    }
  })

  it('omits cut words from both renderers without changing the saved transcript', () => {
    const words = [8, 12, 17].map((t, i) => ({
      id: String(i),
      text: 'word' + i,
      confidence: 1,
      ...range(t, t + 0.4)
    }))
    expect(
      groupWordsIntoCues(words, 3, selection).flatMap((c) => c.words.map((w) => w.id))
    ).toEqual(['0', '2'])
    expect(groupWordsIntoCues(words, 3, trim).flatMap((c) => c.words)).toHaveLength(3)
  })
})
