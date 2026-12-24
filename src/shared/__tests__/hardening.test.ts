import { describe, expect, it } from 'vitest'
import { CAPTION_LANGUAGE_OPTIONS, isCaptionLanguage } from '../types'
import {
  CAPTION_RENDERER_CRASH_MESSAGE,
  buildAudioFilter,
  buildVideoFilter,
  classifyFfmpegBuildConf,
  clampTrackGain,
  isRecoverableEncoderError
} from '../ffmpeg-args'
import { parseByteRange } from '../http-range'
import { BLUR_GBLUR_STEPS, getBlurSigma, getDefaultLayout, getPreviewBlurSigma } from '../layout'
import { getCaptionFallbackFontStack, isRtlCaptionLanguage } from '../caption-renderer'
import type { ClipMetadata } from '../types'

const clip: ClipMetadata = {
  filePath: 'clip.mp4',
  fileName: 'clip.mp4',
  width: 1920,
  height: 1080,
  fps: 60,
  durationSec: 30,
  videoCodec: 'h264',
  isHdr: false,
  audioTracks: []
}

describe('FFmpeg license check classification', () => {
  it('only reports GPL when forbidden flags are actually present', () => {
    expect(classifyFfmpegBuildConf('  configuration:\n    --enable-version3\n    --enable-libvpl')).toBe(
      'verified'
    )
    expect(classifyFfmpegBuildConf('  configuration:\n    --enable-gpl\n    --enable-libx264')).toBe('gpl')
    expect(classifyFfmpegBuildConf('  configuration:\n    --enable-nonfree')).toBe('gpl')
  })

  it('treats empty or unreadable output (timeout, blocked by antivirus) as unknown, never GPL', () => {
    expect(classifyFfmpegBuildConf('')).toBe('unknown')
    expect(classifyFfmpegBuildConf('Access is denied.')).toBe('unknown')
  })

  it('never retries another encoder after a caption renderer crash or license problem', () => {
    expect(isRecoverableEncoderError(CAPTION_RENDERER_CRASH_MESSAGE, 0)).toBe(false)
    expect(
      isRecoverableEncoderError(
        "Clip2Short couldn't finish checking its media engine, so it can't export yet.",
        0
      )
    ).toBe(false)
  })
})

describe('media:// byte-range parsing', () => {
  it('handles full, open-ended, bounded, and suffix ranges', () => {
    expect(parseByteRange(null, 1000)).toEqual({ kind: 'full' })
    expect(parseByteRange('bytes=0-', 1000)).toEqual({ kind: 'partial', start: 0, end: 999 })
    expect(parseByteRange('bytes=100-199', 1000)).toEqual({ kind: 'partial', start: 100, end: 199 })
    expect(parseByteRange('bytes=900-5000', 1000)).toEqual({ kind: 'partial', start: 900, end: 999 })
    expect(parseByteRange('bytes=-200', 1000)).toEqual({ kind: 'partial', start: 800, end: 999 })
    expect(parseByteRange('bytes=-5000', 1000)).toEqual({ kind: 'partial', start: 0, end: 999 })
  })

  it('rejects malformed, multi-range, and out-of-bounds requests as unsatisfiable (416)', () => {
    expect(parseByteRange('bytes=-', 1000)).toEqual({ kind: 'unsatisfiable' })
    expect(parseByteRange('bytes=0-1,5-9', 1000)).toEqual({ kind: 'unsatisfiable' })
    expect(parseByteRange('items=0-5', 1000)).toEqual({ kind: 'unsatisfiable' })
    expect(parseByteRange('bytes=1000-', 1000)).toEqual({ kind: 'unsatisfiable' })
    expect(parseByteRange('bytes=500-100', 1000)).toEqual({ kind: 'unsatisfiable' })
    expect(parseByteRange('bytes=-0', 1000)).toEqual({ kind: 'unsatisfiable' })
    expect(parseByteRange('bytes=0-', 0)).toEqual({ kind: 'unsatisfiable' })
  })
})

describe('background blur parity (preview canvas vs FFmpeg gblur)', () => {
  it('fits the entire foreground even for recordings taller than the Short', () => {
    const layout = getDefaultLayout('blur')
    expect(buildVideoFilter(clip, layout, 60)).toContain('[vfg]scale=1080:-2:')
    expect(buildVideoFilter({ ...clip, width: 720, height: 1600 }, layout, 60)).toContain('[vfg]scale=-2:1920:')
  })

  it('scales the export sigma linearly into preview canvas pixels', () => {
    expect(getBlurSigma(24)).toBe(24)
    expect(getBlurSigma(2)).toBe(8)
    expect(getBlurSigma(99)).toBe(48)
    expect(getPreviewBlurSigma(24, 1080)).toBeCloseTo(24)
    expect(getPreviewBlurSigma(24, 540)).toBeCloseTo(12)
    expect(getPreviewBlurSigma(24, 360)).toBeCloseTo(8)
  })

  it('runs gblur with enough passes to match a true Gaussian in both blur layouts', () => {
    for (const mode of ['blur', 'wide-blur'] as const) {
      const filter = buildVideoFilter(clip, { ...getDefaultLayout(mode), blurStrength: 24 }, 60)
      expect(filter).toContain('crop=540:960')
      expect(filter).toContain('scale=1080:1920:flags=bicubic')
      expect(filter).toContain(`gblur=sigma=12:steps=${BLUR_GBLUR_STEPS}`)
    }
    expect(BLUR_GBLUR_STEPS).toBeGreaterThanOrEqual(3)
  })
})

describe('track gain (0-200%)', () => {
  it('clamps gain to 0..2 and passes boosted gain through to FFmpeg', () => {
    expect(clampTrackGain(1.7)).toBe(1.7)
    expect(clampTrackGain(3)).toBe(2)
    expect(clampTrackGain(-1)).toBe(0)
    expect(clampTrackGain(Number.NaN)).toBe(1)
    const { filter } = buildAudioFilter(1, [{ audioIndex: 0, enabled: true, gain: 5 }])
    expect(filter).toMatch(/volume=2\.000,alimiter=limit=0\.794[^,;]*\[aout\]$/)
  })
})

describe('caption languages and scripts', () => {
  it('offers unique Whisper codes that both Small and Turbo support', () => {
    const codes = CAPTION_LANGUAGE_OPTIONS.map((o) => o.value)
    expect(new Set(codes).size).toBe(codes.length)
    expect(codes[0]).toBe('auto')
    expect(codes).toEqual(expect.arrayContaining(['ja', 'ko', 'ru', 'pl', 'tr', 'zh', 'ar']))
    // Cantonese ('yue') only exists in large-v3 vocabularies, not in Small
    expect(codes).not.toContain('yue')
    expect(isCaptionLanguage('ja')).toBe(true)
    expect(isCaptionLanguage('--model')).toBe(false)
  })

  it('lays out Arabic, Persian, and Hebrew right to left', () => {
    expect(isRtlCaptionLanguage('ar')).toBe(true)
    expect(isRtlCaptionLanguage('he')).toBe(true)
    expect(isRtlCaptionLanguage('fa')).toBe(true)
    expect(isRtlCaptionLanguage('en')).toBe(false)
    expect(isRtlCaptionLanguage(undefined)).toBe(false)
  })

  it('puts the right CJK font first so Han characters use the correct regional glyphs', () => {
    const ja = getCaptionFallbackFontStack('ja')
    const zh = getCaptionFallbackFontStack('zh')
    expect(ja.indexOf('Yu Gothic UI')).toBeLessThan(ja.indexOf('Microsoft YaHei UI'))
    expect(zh.indexOf('Microsoft YaHei UI')).toBeLessThan(zh.indexOf('Yu Gothic UI'))
    expect(getCaptionFallbackFontStack('ko').startsWith('"Malgun Gothic"')).toBe(true)
    expect(getCaptionFallbackFontStack('en')).toContain('sans-serif')
  })
})
