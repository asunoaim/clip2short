import { describe, expect, it } from 'vitest'
import { getDefaultCaptionStyle } from '../captions'
import { getDefaultLayout } from '../layout'
import { canReuseTranscript, captionExportIssue, openEarlierShort, sanitizeSession, type ClipSession } from '../session'
import { createHistory, pushHistory, redoHistory, undoHistory } from '../history'
import { exportFrameRates } from '../types'

it('offers 120 fps for recordings that round to 120 fps or faster', () => {
  for (const fps of [119.5, 120, 120000 / 1001, 120.01, 121, 144, 165, 240]) {
    expect(exportFrameRates(fps)).toEqual([30, 60, 120])
  }
  for (const fps of [NaN, Infinity, 0, 15, 24, 25, 29.97, 30, 50, 59.94, 60, 90, 100, 119.49]) {
    expect(exportFrameRates(fps)).toEqual([30, 60])
  }
})

describe('clip sessions', () => {
  const session: ClipSession = {
    version: 1,
    metadata: {
      filePath: 'D:\\rec\\clip1.mkv',
      fileName: 'clip1.mkv',
      width: 1920,
      height: 1080,
      fps: 60,
      durationSec: 120,
      videoCodec: 'h264',
      isHdr: false,
      audioTracks: []
    },
    layout: getDefaultLayout('split', 1920, 1080),
    trim: { startSec: 0, endSec: 120 },
    captions: {
      clipId: 'x',
      language: 'de',
      modelId: 'small-q5_1',
      audioIndex: 1,
      transcribedRange: { startSec: 0, endSec: 120 },
      words: [{ id: 'a', text: 'hallo', startSec: 1, endSec: 2, confidence: 0.9 }]
    },
    captionStyle: getDefaultCaptionStyle('split'),
    audioMix: [{ audioIndex: 0, enabled: true, gain: 1 }],
    captionSourceIndex: 1,
    captionLanguage: 'auto',
    fps: 60,
    bitrateMbps: 16
  }

  it('restores edited words and their input settings together on undo', () => {
    const original = { ...session, captions: { ...session.captions!, edited: true } }
    const replacement = {
      ...session, captionSourceIndex: 0, captionLanguage: 'en' as const,
      captions: { ...session.captions!, audioIndex: 0, words: [] }
    }
    const first = pushHistory(createHistory<ClipSession>(original), replacement)
    const restored = undoHistory(first)
    expect(restored.present).toEqual(original)
    expect(redoHistory(restored).present).toEqual(replacement)
  })

  it('distinguishes missing captions from silence, disabled captions and incomplete coverage', () => {
    const missing = { ...session, captions: null }
    expect(captionExportIssue(missing, true)).toBe('missing')
    expect(captionExportIssue(missing, false)).toBeNull()
    expect(captionExportIssue({ ...missing, captionStyle: { ...session.captionStyle, enabled: false } }, true)).toBeNull()
    const silent = { ...session, captions: { ...session.captions!, words: [] } }
    expect(captionExportIssue(silent, true)).toBeNull()
    expect(captionExportIssue({ ...silent, trim: { startSec: 0, endSec: 121 } }, true)).toBe('partial')
    expect(captionExportIssue({ ...session, trim: { startSec: 0, endSec: 120.5 } }, true)).toBeNull()
  })

  it('opens an earlier edit without nesting the session or losing the active edit', () => {
    const { version, metadata, ...edit } = session
    const saved = {
      version, metadata, ...edit, captionStyle: { ...edit.captionStyle, enabled: false },
      shorts: {
        id: 'two', name: 'Middle',
        before: [{ id: 'one', name: 'Intro', edit }],
        after: [{ id: 'three', name: 'Finish', edit: { ...edit, bitrateMbps: 24 } }]
      }
    }
    const earlier = openEarlierShort(saved, 'one')!
    expect(earlier.captionStyle.enabled).toBe(true)
    expect(earlier.shorts?.after.map(row => row.name)).toEqual(['Middle', 'Finish'])
    expect(earlier.shorts?.after[0].edit).not.toHaveProperty('shorts')
    expect(openEarlierShort(earlier, 'two')).toEqual(saved)
    expect(openEarlierShort(saved, 'stale')).toBeNull()
    expect(openEarlierShort(session, 'one')).toBeNull()
  })

  it('preserves older targets and only accepts a valid relative quality setting', () => {
    for (const bitrateMbps of [8, 16, 24]) {
      const restored = sanitizeSession({ ...session, bitrateMbps }, 'clip.mkv')!
      expect(restored.bitrateMbps).toBe(bitrateMbps)
      expect(restored.qualityRatio).toBeUndefined()
      expect(restored.shorts).toBeUndefined()
    }
    for (const qualityRatio of [-1, 0, 1.1, NaN, '0.5']) {
      expect(sanitizeSession({ ...session, qualityRatio }, 'clip.mkv')?.qualityRatio).toBeUndefined()
    }
    for (const qualityRatio of [0.5, 1]) {
      expect(sanitizeSession({ ...session, qualityRatio }, 'clip.mkv')?.qualityRatio).toBe(qualityRatio)
    }
  })

  it('survives a round trip and always uses the current file path', () => {
    const back = sanitizeSession(JSON.parse(JSON.stringify(session)), 'D:\\rec\\clip1.mp4')
    expect(back).toEqual({ ...session, metadata: { ...session.metadata, filePath: 'D:\\rec\\clip1.mp4' } })
  })

  it('restores each Short at its chosen frame rate and checks the current recording', () => {
    const saved = {
      ...session, fps: 120, metadata: { ...session.metadata, fps: 120000 / 1001 },
      shorts: {
        id: 'two', name: 'Middle',
        before: [{ id: 'one', name: 'Start', edit: { ...session, fps: 30 } }],
        after: [{ id: 'three', name: 'Finish', edit: { ...session, fps: 120 } }]
      }
    }
    const restored = sanitizeSession(saved, 'clip.mp4')!
    expect(restored.fps).toBe(120)
    expect(restored.shorts?.before[0].edit.fps).toBe(30)
    expect(restored.shorts?.after[0].edit.fps).toBe(120)

    const slower = sanitizeSession(saved, 'clip.mp4', { sourceFps: 60 })!
    expect(slower.fps).toBe(60)
    expect(slower.shorts?.before[0].edit.fps).toBe(30)
    expect(slower.shorts?.after[0].edit.fps).toBe(60)
  })

  it('restores valid pause cuts and ignores a damaged edit without losing the session', () => {
    const pauses = { audioIndex: 0, paddingSec: 1, cuts: [{ startSec: 3, endSec: 8 }] }
    const saved = { ...session, trim: { ...session.trim, pauses } }
    expect(sanitizeSession(saved, 'clip.mp4')?.trim.pauses).toEqual(pauses)
    pauses.cuts[0].endSec = 200
    expect(sanitizeSession(saved, 'clip.mp4')?.trim).toEqual(session.trim)
  })

  it('reopens the scan and restored pauses and discards malformed analysis separately', () => {
    const cuts = [{ startSec: 3, endSec: 8 }]
    const scan = { startSec: 0, endSec: 120, speech: [{ startSec: 1, endSec: 2 }] }
    const restored = [{ startSec: 12, endSec: 16 }]
    const pauses = { audioIndex: 0, paddingSec: 1, cuts, scan, restored }
    const saved = { ...session, trim: { ...session.trim, pauses } }
    expect(sanitizeSession(JSON.parse(JSON.stringify(saved)), 'clip.mp4')?.trim.pauses).toEqual(pauses)
    scan.speech[0].endSec = -1
    restored[0].startSec = -1
    expect(sanitizeSession(saved, 'clip.mp4')?.trim.pauses).toEqual({ audioIndex: 0, paddingSec: 1, cuts })
  })

  it('rejects unusable data and drops damaged words', () => {
    expect(sanitizeSession(null, 'x')).toBeNull()
    expect(sanitizeSession({ ...session, version: 2 }, 'x')).toBeNull()
    expect(sanitizeSession({ ...session, trim: { startSec: 5, endSec: 1 } }, 'x')).toBeNull()
    expect(sanitizeSession({ ...session, trim: { startSec: 0, endSec: 500 } }, 'x')).toBeNull()
    const bad = { ...session, captions: { ...session.captions!, words: [{ id: 1 }, session.captions!.words[0]] } }
    expect(sanitizeSession(bad, 'x')?.captions?.words).toHaveLength(1)
  })

  it('reuses a transcript made with Auto even after the trim got shorter', () => {
    const wanted = { modelId: 'small-q5_1' as const, language: 'auto' as const, audioIndex: 1 }
    expect(canReuseTranscript(session, wanted)).toBe(true)
    expect(canReuseTranscript({ ...session, trim: { startSec: 10, endSec: 30 } }, wanted)).toBe(true)
    expect(canReuseTranscript(session, { ...wanted, language: 'en' })).toBe(false)
    expect(canReuseTranscript(session, { ...wanted, modelId: 'large-v3-turbo-q5_0' })).toBe(false)
    const edited = { ...session, captions: { ...session.captions!, edited: true } }
    expect(canReuseTranscript(edited, { ...wanted, language: 'en' })).toBe(true)
  })
})
