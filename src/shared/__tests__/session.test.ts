import { describe, expect, it } from 'vitest'
import { getDefaultCaptionStyle } from '../captions'
import { getDefaultLayout } from '../layout'
import { canReuseTranscript, captionExportIssue, matchingTranscript, sanitizeSession, type ClipSession } from '../session'
import { createHistory, pushHistory, redoHistory, switchShortHistory, undoHistory } from '../history'
import { exportFrameRates } from '../types'

it('offers 120 fps only when the timeline reports a 120 fps source', () => {
  for (const fps of [120, 120000 / 1001, 120.01]) {
    expect(exportFrameRates(fps)).toEqual([30, 60, 120])
  }
  for (const fps of [0, 30, 60, 100, 119, 121, 144, 240]) {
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

  it('protects edited words and their input settings across Short switches and removal', () => {
    const original = { ...session, captions: { ...session.captions!, edited: true } }
    const replacement = {
      ...session, captionSourceIndex: 0, captionLanguage: 'en' as const,
      captions: { ...session.captions!, audioIndex: 0, words: [] }
    }
    const first = pushHistory(createHistory<ClipSession>(original), replacement)
    const parked = new Map<string, typeof first>()
    const rows = [{ id: 'a' }, { id: 'b' }]
    const second = switchShortHistory(parked, rows, 'a', first, 'b', session)
    expect(second.past).toHaveLength(0)
    const back = switchShortHistory(parked, rows, 'b', second, 'a', replacement)
    const restored = undoHistory(back)
    expect(restored.present).toEqual(original)
    expect(redoHistory(restored).present).toEqual(replacement)
    expect(switchShortHistory(parked, [rows[0]], 'a', restored, 'a', original)).toBe(restored)
    expect(parked.size).toBe(0)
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

  it('shares only a matching unedited transcript with a fresh Short', () => {
    const rows = [{ id: 'one', name: 'Intro', edit: session }]
    const fresh = { ...session, captions: null }
    expect(matchingTranscript(rows, fresh, 'small-q5_1')).toBe(session.captions)
    expect(matchingTranscript(rows, { ...fresh, captionSourceIndex: 0 }, 'small-q5_1')).toBeNull()
    expect(matchingTranscript(rows, { ...fresh, captionLanguage: 'en' }, 'small-q5_1')).toBeNull()
    expect(matchingTranscript(rows, fresh, 'large-v3-turbo-q5_0')).toBeNull()
    expect(matchingTranscript(rows, { ...fresh, trim: { startSec: 0, endSec: 122 } }, 'small-q5_1')).toBeNull()
    const edited = { ...session, captions: { ...session.captions!, edited: true } }
    expect(matchingTranscript([{ ...rows[0], edit: edited }], fresh, 'small-q5_1')).toBeNull()
  })

  it('reuses matching words without changing the saved caption choice for either Short', () => {
    const off = { ...session, captionStyle: { ...session.captionStyle, enabled: false } }
    const rows = [{ id: 'one', name: 'Intro', edit: session }]
    expect(matchingTranscript(rows, { ...off, captions: null }, 'small-q5_1')).toBe(session.captions)
    const saved = { ...off, shorts: { id: 'two', name: 'Finish', before: rows, after: [] } }
    const restored = sanitizeSession(JSON.parse(JSON.stringify(saved)), 'clip.mkv')
    expect(restored?.captionStyle.enabled).toBe(false)
    expect(restored?.captions).toEqual(session.captions)
    expect(restored?.shorts?.before[0].edit.captionStyle.enabled).toBe(true)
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
