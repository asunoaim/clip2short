import { describe, expect, it } from 'vitest'
import {
  classifyObsAudioTracks,
  computeCrossCorrelationSnr,
  previewAudioMix
} from '@shared/audio-analysis'
import {
  defaultSplitCursor,
  previewCaptionSplit,
  findActiveWordId,
  getActiveCueAtTime,
  getDefaultCaptionStyle,
  groupWordsIntoCues,
  inspectAdjacentMerge,
  mergeCaptionWordWithNext,
  parseWhisperJsonBytes,
  splitCaptionWord
} from '@shared/captions'
import {
  isGpuRelatedWhisperError,
  parseVulkanDevices,
  selectBestVulkanDevice
} from '@shared/whisper-devices'
import {
  CAPTION_BAND_HEIGHT,
  CAPTION_STYLES,
  getActiveWordOverhang,
  getCaptionBandRect,
  getExportCaptionBand,
  getCaptionFrameKey,
  getWordSpaceWidth,
  segmentTextRuns
} from '@shared/caption-renderer'
import { buildExportArgs } from '@shared/ffmpeg-args'
import { getDefaultLayout } from '@shared/layout'
import type { AudioTrackInfo, CaptionDocument, ClipMetadata } from '@shared/types'

function utf8BytesAsLatin1(str: string): string {
  const bytes = new TextEncoder().encode(str)
  let out = ''
  for (const b of bytes) out += String.fromCharCode(b)
  return out
}

function splitUtf8Tokens(str: string, splitAtByte: number): [string, string] {
  const bytes = new TextEncoder().encode(str)
  const first = Array.from(bytes.slice(0, splitAtByte), (b) => String.fromCharCode(b)).join('')
  const second = Array.from(bytes.slice(splitAtByte), (b) => String.fromCharCode(b)).join('')
  return [first, second]
}

describe('parseWhisperJsonBytes (latin1 byte-safe BPE parser)', () => {
  it('reassembles split multi-byte UTF-8 characters (ü, é, ñ, ã, emoji) across BPE tokens', () => {
    const [u1, u2] = splitUtf8Tokens(' über', 2) // splits inside 0xC3 0xBC
    const [e1, e2] = splitUtf8Tokens(' café', 5) // splits inside 0xC3 0xA9
    const [n1, n2] = splitUtf8Tokens(' español', 6) // splits inside 0xC3 0xB1
    const [a1, a2] = splitUtf8Tokens(' não', 3) // splits inside 0xC3 0xA3
    const [em1, em2] = splitUtf8Tokens(' 🔥', 3) // splits 4-byte emoji

    const payload = {
      result: { language: 'de' },
      transcription: [
        {
          offsets: { from: 0, to: 3000 },
          tokens: [
            { text: '[_BEG_]', offsets: { from: 0, to: 0 }, p: 0.99, t_dtw: -1 },
            { text: u1, offsets: { from: 100, to: 300 }, p: 0.9, t_dtw: 12 },
            { text: u2, offsets: { from: 300, to: 500 }, p: 0.92, t_dtw: 30 },
            { text: e1, offsets: { from: 600, to: 800 }, p: 0.88, t_dtw: 60 },
            { text: e2, offsets: { from: 800, to: 950 }, p: 0.94, t_dtw: 80 },
            { text: n1, offsets: { from: 1000, to: 1200 }, p: 0.8, t_dtw: 102 },
            { text: n2, offsets: { from: 1200, to: 1450 }, p: 0.86, t_dtw: 120 },
            { text: a1, offsets: { from: 1500, to: 1700 }, p: 0.91, t_dtw: 150 },
            { text: a2, offsets: { from: 1700, to: 1850 }, p: 0.95, t_dtw: 170 },
            { text: em1, offsets: { from: 1900, to: 2100 }, p: 0.99, t_dtw: 190 },
            { text: em2, offsets: { from: 2100, to: 2300 }, p: 0.99, t_dtw: 210 },
            { text: '[_TT_120]', offsets: { from: 2300, to: 2300 }, p: 0.99, t_dtw: -1 },
            { text: '[BLANK_AUDIO]', offsets: { from: 2400, to: 2500 }, p: 0.5, t_dtw: -1 }
          ]
        }
      ]
    }

    const { words, detectedLanguage } = parseWhisperJsonBytes(JSON.stringify(payload), 10, 0)
    expect(detectedLanguage).toBe('de')
    expect(words.map((w) => w.text)).toEqual(['über', 'café', 'español', 'não', '🔥'])
    // DTW centiseconds (t_dtw = 12 -> 0.12s) should take precedence over offsets.from (0.10s)
    expect(words[0].startSec).toBeCloseTo(0.12, 2)
    expect(words[1].startSec).toBeCloseTo(0.6, 2)
  })

  it('falls back to offsets when t_dtw is unset, shifts by timeOffsetSec, and splits long CJK runs', () => {
    const cjk = utf8BytesAsLatin1('これはとても長い日本語の字幕テストです')
    const payload = {
      result: { language: 'ja' },
      transcription: [
        {
          offsets: { from: 500, to: 2500 },
          tokens: [{ text: cjk, offsets: { from: 500, to: 2500 }, p: 0.85, t_dtw: -1 }]
        }
      ]
    }
    const { words } = parseWhisperJsonBytes(JSON.stringify(payload), 30, 5.0)
    expect(words.length).toBeGreaterThan(2)
    expect(words[0].startSec).toBeCloseTo(5.5, 2)
    expect(words[words.length - 1].endSec).toBeCloseTo(7.5, 2)
  })
})

describe('groupWordsIntoCues (trim-aware grouping)', () => {
  it('excludes deleted words, clips to trimRange, and splits on pauses and punctuation', () => {
    const words = [
      { id: 'w0', text: 'Outside', startSec: 0.5, endSec: 1.0, confidence: 0.9 },
      { id: 'w1', text: 'Insane', startSec: 2.0, endSec: 2.4, confidence: 0.9 },
      { id: 'w2', text: 'um', startSec: 2.45, endSec: 2.6, confidence: 0.5, deleted: true },
      { id: 'w3', text: 'clutch!', startSec: 2.62, endSec: 3.0, confidence: 0.95 },
      { id: 'w4', text: 'Let’s', startSec: 3.1, endSec: 3.4, confidence: 0.9 },
      { id: 'w5', text: 'go', startSec: 4.1, endSec: 4.5, confidence: 0.9 }, // >0.35s pause
      { id: 'w6', text: 'AfterTrim', startSec: 8.0, endSec: 8.5, confidence: 0.9 }
    ]

    const cues = groupWordsIntoCues(words, 3, { startSec: 2.0, endSec: 5.0 })
    expect(cues.map((c) => c.words.map((w) => w.text))).toEqual([
      ['Insane', 'clutch!'],
      ['Let’s'],
      ['go']
    ])

    const hit = getActiveCueAtTime(cues, 2.75)
    expect(hit?.cue.words[hit.activeWordIndex].text).toBe('clutch!')
  })

  it('finds active transcript words via binary search identically to linear scan across gaps and deleted words', () => {
    const words = [
      { id: 'w0', text: 'First', startSec: 1.0, endSec: 1.3, confidence: 0.9 },
      { id: 'w1', text: 'skip', startSec: 1.35, endSec: 1.6, confidence: 0.4, deleted: true },
      { id: 'w2', text: 'second', startSec: 1.65, endSec: 2.0, confidence: 0.95 },
      { id: 'w3', text: 'third', startSec: 2.01, endSec: 2.35, confidence: 0.92 },
      { id: 'w4', text: 'later', startSec: 10.0, endSec: 10.4, confidence: 0.9 }
    ]
    const linear = (t: number) => {
      for (const w of words) {
        if (w.deleted) continue
        if (t >= w.startSec - 0.02 && t <= w.endSec + 0.04) return w.id
      }
      return null
    }
    const probes = [0, 0.97, 0.99, 1.15, 1.33, 1.45, 1.64, 2.0, 2.02, 2.38, 5.0, 9.99, 10.2, 10.45]
    for (const t of probes) {
      expect(findActiveWordId(words, t)).toBe(linear(t))
    }
  })

  it('clamps Whisper silence-stretched word durations, times out after 1.0s, and never pulls post-pause words early', () => {
    // Mirrors real whisper-cli output across a 5-second quiet pause:
    // "Wait" spoken at 1.94s has offsets.to stretched to 6.90s, followed by "nice" at 7.00s.
    const payload = {
      result: { language: 'en' },
      transcription: [
        {
          offsets: { from: 1500, to: 11000 },
          tokens: [
            { text: ' Wait', offsets: { from: 1900, to: 6900 }, p: 0.96, t_dtw: 194 },
            { text: '.', offsets: { from: 6900, to: 6900 }, p: 0.5, t_dtw: 240 },
            { text: ' nice', offsets: { from: 6950, to: 7300 }, p: 0.95, t_dtw: 700 },
            { text: ' shot', offsets: { from: 7300, to: 11000 }, p: 0.94, t_dtw: 735 }
          ]
        }
      ]
    }

    const { words } = parseWhisperJsonBytes(JSON.stringify(payload), 15, 0)
    expect(words.map((w) => w.text)).toEqual(['Wait.', 'nice', 'shot'])
    // Stretched 6.90s offset must NOT hide the 5s pause
    expect(words[0].endSec).toBeLessThan(2.6)
    expect(words[2].endSec).toBeLessThan(8.0)

    const cues = groupWordsIntoCues(words, 3)
    // Pause cleanly splits "Wait." from "nice shot" so "nice" is never pulled 5s early
    expect(cues.map((c) => c.words.map((w) => w.text))).toEqual([['Wait.'], ['nice', 'shot']])

    // Active during spoken word and short 1.0s timeout window
    expect(getActiveCueAtTime(cues, 2.1)?.cue.words[0].text).toBe('Wait.')
    expect(getActiveCueAtTime(cues, 2.85)?.cue.words[0].text).toBe('Wait.')
    // Timed out after 1.0s of silence (still quiet until 7.0s)
    expect(getActiveCueAtTime(cues, 3.1)).toBeNull()
    expect(getActiveCueAtTime(cues, 6.5)).toBeNull()
    // Next cue appears right on time at 7.0s and times out 1.0s after "shot" (7.35s -> 8.35s)
    expect(getActiveCueAtTime(cues, 7.05)?.cue.words[0].text).toBe('nice')
    expect(getActiveCueAtTime(cues, 8.2)?.cue.words[1].text).toBe('shot')
    expect(getActiveCueAtTime(cues, 8.5)).toBeNull()
  })

  it('prevents non-DTW leading silence offsets from pulling the first word after a pause early', () => {
    const payload = {
      result: { language: 'en' },
      transcription: [
        {
          offsets: { from: 2000, to: 8500 },
          tokens: [
            { text: ' Oh', offsets: { from: 3000, to: 7900 }, p: 0.9, t_dtw: -1 },
            { text: ' my', offsets: { from: 7900, to: 8150 }, p: 0.92, t_dtw: -1 },
            { text: ' god', offsets: { from: 8150, to: 8500 }, p: 0.94, t_dtw: -1 }
          ]
        }
      ]
    }
    const { words } = parseWhisperJsonBytes(JSON.stringify(payload), 12, 0)
    // "Oh" should be pulled forward near 7.9s, not shown at 3.0s
    expect(words[0].startSec).toBeGreaterThan(7.3)
    expect(words[0].startSec).toBeLessThanOrEqual(7.9)
    const cues = groupWordsIntoCues(words, 3)
    expect(getActiveCueAtTime(cues, 4.5)).toBeNull()
    expect(getActiveCueAtTime(cues, 7.95)?.cue.words[1].text).toBe('my')
  })
})

describe('audio-analysis (peak-SNR cross-correlation & OBS classification)', () => {
  function seededNoise(length: number, seed = 1337): Float32Array {
    const out = new Float32Array(length)
    let x = seed >>> 0
    for (let i = 0; i < length; i++) {
      x = (1664525 * x + 1013904223) >>> 0
      out[i] = (x / 0xffffffff) * 2 - 1
    }
    return out
  }

  it('detects a quiet (-12 dB) phase-inverted mic stem delayed by 18 ms inside loud gameplay', () => {
    const sr = 16000
    const len = sr * 4
    const game = seededNoise(len, 101)
    const mic = seededNoise(len, 202)
    // Add speech-like bursts to mic
    for (let i = 0; i < len; i++) {
      const env = Math.sin((2 * Math.PI * i) / (sr * 0.8)) > 0 ? 1 : 0.05
      mic[i] *= env * 0.6
    }

    const delaySamples = Math.round(0.018 * sr) // 18 ms lag
    const master = new Float32Array(len)
    const micGain = 0.25 // -12 dB relative to game!
    for (let i = 0; i < len; i++) {
      const delayedMic = i >= delaySamples ? mic[i - delaySamples] : 0
      // Phase-inverted mic mixed under loud game
      master[i] = game[i] * 0.85 - delayedMic * micGain
    }

    const res = computeCrossCorrelationSnr(master, mic, sr, 50)
    expect(res.isContained).toBe(true)
    expect(res.zScore).toBeGreaterThanOrEqual(6.0)
    expect(Math.abs(res.bestLagMs - 18)).toBeLessThan(3.0)

    // Unrelated tracks should NOT trigger false positives
    const unrelated = seededNoise(len, 999)
    const neg = computeCrossCorrelationSnr(master, unrelated, sr, 50)
    expect(neg.isContained).toBe(false)
  })

  it('selects Master Mix alone for export and isolated Mic for captions when contained', () => {
    const tracks: AudioTrackInfo[] = [
      { streamIndex: 1, audioIndex: 0, codec: 'aac', channels: 2, sampleRate: 48000, title: 'Track 1' },
      { streamIndex: 2, audioIndex: 1, codec: 'aac', channels: 1, sampleRate: 48000, title: 'Mic' }
    ]
    const classified = classifyObsAudioTracks(
      tracks,
      { 0: 0.4, 1: 0.38 },
      [{ masterIndex: 0, stemIndex: 1, peakAbs: 0.26, zScore: 14.2, isContained: true }]
    )
    expect(classified.recommendedCaptionAudioIndex).toBe(1)
    expect(classified.recommendedAudioMix).toEqual([
      { audioIndex: 0, enabled: true, gain: 1 },
      { audioIndex: 1, enabled: false, gain: 1 }
    ])
  })

  it('mixes separate Mic (100%) and Game (63%) stems when no Master Mix exists', () => {
    const tracks: AudioTrackInfo[] = [
      { streamIndex: 1, audioIndex: 0, codec: 'aac', channels: 2, sampleRate: 48000, title: 'Game Audio' },
      { streamIndex: 2, audioIndex: 1, codec: 'aac', channels: 1, sampleRate: 48000, title: 'Microphone' }
    ]
    const classified = classifyObsAudioTracks(tracks, { 0: 0.1, 1: 0.45 }, [])
    expect(classified.recommendedCaptionAudioIndex).toBe(1)
    expect(classified.recommendedAudioMix).toEqual([
      { audioIndex: 0, enabled: true, gain: 0.63 },
      { audioIndex: 1, enabled: true, gain: 1 }
    ])
  })

  it('can solo a muted track without changing the saved or exported mix', () => {
    const mix = [
      { audioIndex: 0, enabled: true, gain: 0.63 },
      { audioIndex: 1, enabled: false, gain: 0 }
    ]
    expect(previewAudioMix(mix, 1)).toEqual([
      { audioIndex: 0, enabled: false, gain: 0.63 },
      { audioIndex: 1, enabled: true, gain: 1 }
    ])
    expect(previewAudioMix(mix, null)).toBe(mix)
    expect(mix[0].enabled).toBe(true)
    expect(mix[1].gain).toBe(0)
  })

  it('requires clear evidence before lowering a track or labeling it as a mic', () => {
    const tracks = [0, 1].map((audioIndex) => ({
      streamIndex: audioIndex + 1, audioIndex, codec: 'aac', channels: 1, sampleRate: 48000,
      title: 'Audio Track ' + (audioIndex + 1)
    }))
    for (const ratios of [{} as Record<number, number>, { 0: 0, 1: 0 }, { 0: 0.01, 1: 0 }, { 0: 0.4, 1: 0.42 }]) {
      const result = classifyObsAudioTracks(tracks, ratios, [])
      expect(result.analysis.map(t => t.role)).toEqual(['unknown', 'unknown'])
      expect(result.recommendedAudioMix.map(t => t.gain)).toEqual([1, 1])
    }
    for (const voice of [0, 1]) {
      const result = classifyObsAudioTracks(tracks, { 0: 0, 1: 0, [voice]: 0.25 }, [])
      expect(result.recommendedCaptionAudioIndex).toBe(voice)
      expect(result.analysis[voice].role).toBe('mic')
      expect(result.recommendedAudioMix[voice].gain).toBe(1)
      expect(result.recommendedAudioMix[1 - voice].gain).toBe(0.63)
    }
  })
})

describe('caption-renderer helpers & BT.709 FFmpeg overlay args', () => {
  it('keeps the original caption center and even pixel rows for every export size', () => {
    for (const styleId of ['pop', 'pill', 'bold', 'comic'] as const) {
      for (const positionY of [0.18, 0.62, 0.72, 0.84]) {
        for (const fontScale of [0.75, 1, 1.35]) {
          const style = { ...getDefaultCaptionStyle('split'), styleId, fontScale, positionY }
          const full = getCaptionBandRect(style)
          const band = getExportCaptionBand(style)
          expect(band.h).toBeLessThan(full.h)
          expect(band.y % 2).toBe(0)
          expect(band.h % 2).toBe(0)
          expect(band.y + band.h / 2).toBe(full.y + full.h / 2)
        }
      }
    }
  })

  it('computes even-aligned caption band rect and stable caching frame keys', () => {
    const style = getDefaultCaptionStyle('split')
    const band = getCaptionBandRect(style)
    expect(band.h).toBe(CAPTION_BAND_HEIGHT)
    expect(band.y % 2).toBe(0)
    expect(band.y).toBeGreaterThanOrEqual(0)
    expect(band.y + band.h).toBeLessThanOrEqual(1920)

    const doc: CaptionDocument = {
      clipId: 'c1',
      language: 'en',
      modelId: 'small-q5_1',
      audioIndex: 0,
      transcribedRange: { startSec: 0, endSec: 10 },
      words: [{ id: 'w0', text: 'Clutch 🔥', startSec: 1.0, endSec: 2.0, confidence: 0.98 }]
    }

    // Silence -> empty frame key
    expect(getCaptionFrameKey(0.2, doc, style)).toBe('')
    // During pop-in (15ms vs 80ms) -> distinct animation steps
    const k1 = getCaptionFrameKey(1.015, doc, style)
    const k2 = getCaptionFrameKey(1.08, doc, style)
    expect(k1).not.toBe('')
    expect(k1).not.toBe(k2)
    // Settled after 110ms -> identical repeat key
    const k3 = getCaptionFrameKey(1.3, doc, style)
    const k4 = getCaptionFrameKey(1.8, doc, style)
    expect(k3).toBe(k4)

    // Emoji segmentation isolates emoji without stroking it
    const runs = segmentTextRuns('GG 🔥💯!')
    expect(runs).toEqual([
      { text: 'GG ', isEmoji: false },
      { text: '🔥💯', isEmoji: true },
      { text: '!', isEmoji: false }
    ])

    // Word spacing + active-word overhang prevent collisions even on long words across all 4 styles
    expect(getWordSpaceWidth(CAPTION_STYLES.pop, 78)).toBeGreaterThanOrEqual(34)
    expect(getWordSpaceWidth(CAPTION_STYLES.pill, 72)).toBeGreaterThanOrEqual(34)
    expect(getWordSpaceWidth(CAPTION_STYLES.bold, 68)).toBeGreaterThanOrEqual(24)

    const longWordWidth = 420
    expect(getActiveWordOverhang(CAPTION_STYLES.pop, 78, longWordWidth)).toBeGreaterThan(
      (longWordWidth * (CAPTION_STYLES.pop.popScale - 1)) / 2
    )
    expect(getActiveWordOverhang(CAPTION_STYLES.pill, 72, longWordWidth)).toBeGreaterThan(
      (longWordWidth * (CAPTION_STYLES.pill.popScale - 1)) / 2 + 72 * 0.26
    )
    expect(getActiveWordOverhang(CAPTION_STYLES.comic, 90, longWordWidth)).toBeGreaterThan(
      (longWordWidth * (CAPTION_STYLES.comic.popScale - 1)) / 2
    )
  })

  it.each([60, 120] as const)('matches the caption overlay to the %i fps video without -shortest', (fps) => {
    const sampleClip: ClipMetadata = {
      filePath: 'C:\\Clips\\ace.mkv',
      fileName: 'ace.mkv',
      width: 1920,
      height: 1080,
      fps,
      durationSec: 20,
      videoCodec: 'h264',
      isHdr: false,
      audioTracks: [
        { streamIndex: 1, audioIndex: 0, codec: 'aac', channels: 2, sampleRate: 48000, title: 'Master' }
      ]
    }
    const args = buildExportArgs({
      clip: sampleClip,
      layout: getDefaultLayout('split', 1920, 1080),
      trim: { startSec: 2, endSec: 12 },
      audioMix: [{ audioIndex: 0, enabled: true, gain: 1 }],
      settings: { fps, bitrateMbps: 16 },
      encoder: 'h264_nvenc',
      outputPath: 'C:\\Clips\\ace_short.mp4',
      captionOverlay: { bandY: 870, bandHeight: 640 }
    })
    const fcIdx = args.indexOf('-filter_complex')
    const fc = args[fcIdx + 1]
    expect(args).toContain('rawvideo')
    expect(args).toContain('rgba')
    expect(args).toContain('1080x640')
    expect(args[args.indexOf('-r') + 1]).toBe(String(fps))
    expect(fc).toContain(`fps=${fps},`)
    expect(args).toContain('pipe:0')
    expect(args).not.toContain('-shortest')
    expect(fc).toContain('[vbase]setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv[vbase709]')
    expect(fc).toContain('scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuva420p[cap]')
    expect(fc).toContain('[vbase709][cap]overlay=0:870:eof_action=pass,format=yuv420p[vout]')
  })
})

describe('transcript merge & split helpers (Wave 3)', () => {
  it('merges immediately adjacent words cleanly and refuses merging across a cut word', () => {
    const wordsWithCut = [
      { id: 'w0', text: 'I', startSec: 0.5, endSec: 0.7, confidence: 0.95 },
      { id: 'w1', text: 'clut', startSec: 0.8, endSec: 1.0, confidence: 0.45 },
      { id: 'w2', text: 'uh', startSec: 1.0, endSec: 1.1, confidence: 0.3, deleted: true },
      { id: 'w3', text: 'ched', startSec: 1.1, endSec: 1.4, confidence: 0.52 },
      { id: 'w4', text: 'it!', startSec: 1.5, endSec: 1.8, confidence: 0.92 }
    ]

    // Blocked by soft-deleted word so restoring w2 can never create overlapping timestamps
    expect(inspectAdjacentMerge(wordsWithCut, 'w1')).toEqual({
      index: 1,
      nextIndex: null,
      blockedByDeleted: true
    })
    expect(mergeCaptionWordWithNext(wordsWithCut, 'w1')).toBeNull()
    expect(inspectAdjacentMerge(wordsWithCut, 'w4')).toEqual({
      index: 4,
      nextIndex: null,
      blockedByDeleted: false
    })

    // Adjacent non-deleted merge preserves strict monotonic non-overlapping timestamps
    const adjacentWords = [
      { id: 'w0', text: 'I', startSec: 0.5, endSec: 0.7, confidence: 0.95 },
      { id: 'w1', text: 'clut', startSec: 0.8, endSec: 1.0, confidence: 0.45 },
      { id: 'w2', text: 'ched', startSec: 1.0, endSec: 1.4, confidence: 0.52 },
      { id: 'w3', text: 'it!', startSec: 1.5, endSec: 1.8, confidence: 0.92 }
    ]
    const merged = mergeCaptionWordWithNext(adjacentWords, 'w1')
    expect(merged).not.toBeNull()
    expect(merged!.map((w) => w.text)).toEqual(['I', 'clutched', 'it!'])
    expect(merged![1].startSec).toBeCloseTo(0.8, 3)
    expect(merged![1].endSec).toBeCloseTo(1.4, 3)
    expect(merged![1].confidence).toBe(1)
    for (let i = 0; i < merged!.length - 1; i++) {
      expect(merged![i].endSec).toBeLessThanOrEqual(merged![i + 1].startSec + 0.001)
    }
  })

  it('uses the previewed cursor even when the caption already contains spaces', () => {
    const word = { id: 'w', text: 'one more time', startSec: 1, endSec: 1.01, confidence: 1 }
    expect(defaultSplitCursor(word.text)).toBe(3)
    const preview = previewCaptionSplit(word.text, 8)
    expect(preview).toEqual(['one more', 'time'])
    const result = splitCaptionWord([word], word.id, word.text, 8)!
    expect(result.words.map((part) => part.text)).toEqual(preview)
    expect(result.words[0].startSec).toBe(word.startSec)
    expect(result.words[0].endSec).toBe(result.words[1].startSec)
    expect(result.words[1].endSec).toBe(word.endSec)
    expect(word.text).toBe('one more time')
  })

  it('rejects empty parts and cursors inside a combined character', () => {
    const word = { id: 'w', text: 'e\u0301x', startSec: 1, endSec: 2, confidence: 1 }
    expect(defaultSplitCursor(word.text)).toBe(2)
    expect(defaultSplitCursor('e\u0301')).toBeNull()
    for (const cursor of [0, 1, word.text.length]) {
      expect(previewCaptionSplit(word.text, cursor)).toEqual([])
      expect(splitCaptionWord([word], word.id, word.text, cursor)).toBeNull()
    }
  })

  it('splits a word by whitespace, cursor index, or midpoint with proportional bounded timestamps', () => {
    const words = [
      { id: 'w0', text: 'noway', startSec: 2.0, endSec: 3.0, confidence: 0.5 },
      { id: 'w1', text: 'bro', startSec: 3.1, endSec: 3.5, confidence: 0.9 }
    ]

    // Explicit space inserted by user ("no way") -> 2 chars vs 3 chars => 0.4s / 0.6s
    const bySpace = splitCaptionWord(words, 'w0', 'no way')
    expect(bySpace).not.toBeNull()
    expect(bySpace!.words.map((w) => w.text)).toEqual(['no', 'way', 'bro'])
    expect(bySpace!.words[0].startSec).toBeCloseTo(2.0, 3)
    expect(bySpace!.words[0].endSec).toBeCloseTo(2.4, 3)
    expect(bySpace!.words[1].startSec).toBeCloseTo(2.4, 3)
    expect(bySpace!.words[1].endSec).toBeCloseTo(3.0, 3)
    expect(bySpace!.words[0].confidence).toBe(1)

    // Cursor-based split without adding space (cursor at index 2 of "noway")
    const byCursor = splitCaptionWord(words, 'w0', 'noway', 2)
    expect(byCursor).not.toBeNull()
    expect(byCursor!.words.map((w) => w.text)).toEqual(['no', 'way', 'bro'])

    // Repeated split on generated ID never collides
    const splitAgain = splitCaptionWord(bySpace!.words, bySpace!.insertedIds[1], 'wa y')
    expect(splitAgain).not.toBeNull()
    const idSet = new Set(splitAgain!.words.map((w) => w.id))
    expect(idSet.size).toBe(splitAgain!.words.length)

    // Single-character word returns null
    expect(
      splitCaptionWord([{ id: 's0', text: 'I', startSec: 0, endSec: 0.2, confidence: 0.9 }], 's0')
    ).toBeNull()
  })
})

describe('Vulkan multi-GPU device parsing and ranking (Wave 3)', () => {
  it('prefers discrete GPU (uma: 0) over integrated GPU (uma: 1) and rejects software/Dozen adapters', () => {
    const stderr = [
      'ggml_vulkan: Found 3 Vulkan devices:',
      'ggml_vulkan: 0 = Microsoft Direct3D12 (NVIDIA GeForce RTX 3070) (Dozen) | uma: 0 | fp16: 1',
      'ggml_vulkan: 1 = AMD Radeon(TM) Graphics (AMD proprietary driver) | uma: 1 | fp16: 1',
      'ggml_vulkan: 2 = NVIDIA GeForce RTX 3070 (NVIDIA) | uma: 0 | fp16: 1 | warp size: 32'
    ].join('\n')

    const parsed = parseVulkanDevices(stderr)
    expect(parsed).toHaveLength(3)
    expect(parsed[0].isSoftware).toBe(true)
    expect(parsed[1].tier).toBe('integrated')
    expect(parsed[2].tier).toBe('discrete')
    expect(parsed[2].name).toBe('NVIDIA GeForce RTX 3070')

    const best = selectBestVulkanDevice(parsed)
    expect(best?.index).toBe(2)
    expect(best?.name).toBe('NVIDIA GeForce RTX 3070')
  })

  it('returns null when only software Vulkan adapters are present so whisper falls back to CPU', () => {
    const stderr = [
      'ggml_vulkan: 0 = llvmpipe (LLVM 17.0.6, 256 bits) | uma: 1',
      'ggml_vulkan: 1 = Microsoft Basic Render Driver | uma: 1'
    ].join('\n')

    const parsed = parseVulkanDevices(stderr)
    expect(parsed).toHaveLength(2)
    expect(selectBestVulkanDevice(parsed)).toBeNull()
  })

  it('classifies GPU/Vulkan/watchdog/crash errors separately from bad model or audio input errors', () => {
    expect(isGpuRelatedWhisperError('VULKAN_NO_GPU_FOUND: selected Vulkan GPU index is no longer available')).toBe(true)
    expect(isGpuRelatedWhisperError('VULKAN_TIMEOUT: GPU transcription stalled with no progress for 45s')).toBe(true)
    expect(isGpuRelatedWhisperError('vk::DeviceLostError in ggml_vulkan')).toBe(true)
    expect(isGpuRelatedWhisperError('whisper-cli exited with code 3221225477')).toBe(true)
    expect(
      isGpuRelatedWhisperError(
        'whisper-cli exited with code 1: ggml_vulkan: Device memory allocation of size 1.6GB failed | whisper_init_with_params_no_state: failed to load model | error: failed to initialize whisper context'
      )
    ).toBe(true)
    expect(isGpuRelatedWhisperError('whisper-cli exited with code 1: error: failed to open audio.wav')).toBe(false)
    expect(isGpuRelatedWhisperError('whisper-cli exited with code 1: invalid model data (bad magic)')).toBe(false)
  })
})
