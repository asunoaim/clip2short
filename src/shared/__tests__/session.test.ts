import { describe, expect, it } from 'vitest'
import { getDefaultCaptionStyle } from '../captions'
import { getDefaultLayout } from '../layout'
import { canReuseTranscript, sanitizeSession, type ClipSession } from '../session'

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

  it('survives a round trip and always uses the current file path', () => {
    const back = sanitizeSession(JSON.parse(JSON.stringify(session)), 'D:\\rec\\clip1.mp4')
    expect(back).toEqual({ ...session, metadata: { ...session.metadata, filePath: 'D:\\rec\\clip1.mp4' } })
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
