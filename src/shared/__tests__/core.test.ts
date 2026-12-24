import { describe, expect, it } from 'vitest'
import {
  OUTPUT_HEIGHT,
  OUTPUT_WIDTH,
  getDefaultLayout,
  getSplitDimensions,
  getTargetAspect,
  getWideBlurLayoutRects,
  rectToEvenPixels,
  snapRectPosition
} from '@shared/layout'
import {
  buildAudioFilter,
  buildExportArgs,
  buildProxyArgs,
  previewStemFlags,
  buildVideoFilter,
  formatEncoderLabel,
  getEncoderFlags,
  getFallbackEncoders,
  isRecoverableEncoderError
} from '@shared/ffmpeg-args'
import { computeMixedWaveform } from '@shared/audio-analysis'
import { isTransientRenameError, selectProxyFilesToEvict } from '@shared/proxy-cache'
import {
  clampTrimRange,
  formatCompactDuration,
  formatFileSize,
  formatTimecode,
  middleTruncateFilename
} from '@shared/timecode'
import { createHistory, mapHistory, pushHistory, redoHistory, undoHistory } from '@shared/history'
import type { ClipMetadata } from '@shared/types'

const sampleClip: ClipMetadata = {
  filePath: 'C:\\Clips\\valorant_ace.mkv',
  fileName: 'valorant_ace.mkv',
  width: 1920,
  height: 1080,
  fps: 60,
  durationSec: 42.5,
  videoCodec: 'hevc',
  isHdr: false,
  audioTracks: [
    { streamIndex: 1, audioIndex: 0, codec: 'aac', channels: 2, sampleRate: 48000, title: 'Master' },
    { streamIndex: 2, audioIndex: 1, codec: 'aac', channels: 1, sampleRate: 48000, title: 'Mic' }
  ]
}

describe('layout geometry', () => {
  it('always produces even-aligned source pixels clamped inside bounds', () => {
    const px = rectToEvenPixels({ x: 0.3333, y: 0.1111, w: 0.517, h: 0.999 }, 1920, 1080)
    expect(px.x % 2).toBe(0)
    expect(px.y % 2).toBe(0)
    expect(px.w % 2).toBe(0)
    expect(px.h % 2).toBe(0)
    expect(px.x + px.w).toBeLessThanOrEqual(1920)
    expect(px.y + px.h).toBeLessThanOrEqual(1080)
  })

  it('split dimensions always sum to 1920 with even halves', () => {
    for (const ratio of [0.22, 0.3333, 0.41, 0.5]) {
      const { topHeight, bottomHeight } = getSplitDimensions(ratio)
      expect(topHeight % 2).toBe(0)
      expect(bottomHeight % 2).toBe(0)
      expect(topHeight + bottomHeight).toBe(OUTPUT_HEIGHT)
    }
  })

  it('snaps near center line and emits guide', () => {
    const snapped = snapRectPosition({ x: 0.305, y: 0.25, w: 0.4, h: 0.5 })
    expect(snapped.guides.x).toBe(0.5)
    expect(snapped.rect.x).toBeCloseTo(0.3, 4)
  })

  it('wide-blur geometry preserves even pixels, wider horizontal FOV, and optional centered top cam', () => {
    const withCam = getWideBlurLayoutRects({
      blurGameplayHeight: 0.8,
      wideBlurShowCam: true,
      wideBlurCamScale: 0.75,
      wideBlurCamHeight: 0.3,
      wideBlurCamY: 0.1
    })
    expect(withCam.gameplay.w).toBe(OUTPUT_WIDTH)
    expect(withCam.gameplay.h).toBe(1536)
    expect(withCam.gameplay.y % 2).toBe(0)
    // Top blur larger than bottom blur when top cam is enabled
    const topBlur = withCam.gameplay.y
    const botBlur = OUTPUT_HEIGHT - (withCam.gameplay.y + withCam.gameplay.h)
    expect(topBlur).toBeGreaterThan(botBlur)
    expect(withCam.cam).not.toBeNull()
    expect(withCam.cam!.w).toBe(810)
    expect(withCam.cam!.h).toBe(576)
    expect(withCam.cam!.y).toBe(192)
    expect(withCam.cam!.w % 2).toBe(0)
    expect(withCam.cam!.h % 2).toBe(0)
    expect(Math.abs(withCam.cam!.x - (OUTPUT_WIDTH - withCam.cam!.w) / 2)).toBeLessThanOrEqual(2)
    // Facecam source aspect ratio tracks custom Cam Width / Cam Height so nothing stretches
    expect(
      getTargetAspect('wide-blur', 'facecam', 1 / 3, {
        wideBlurCamScale: 0.75,
        wideBlurCamHeight: 0.3
      })
    ).toBeCloseTo(810 / 576, 4)

    // Cam Y clamps inside 1920px frame even with max height + max position
    const clampedCam = getWideBlurLayoutRects({
      wideBlurShowCam: true,
      wideBlurCamHeight: 0.45,
      wideBlurCamY: 0.7
    })
    expect(clampedCam.cam!.y + clampedCam.cam!.h).toBeLessThanOrEqual(OUTPUT_HEIGHT)

    const withoutCam = getWideBlurLayoutRects({
      blurGameplayHeight: 0.8,
      wideBlurShowCam: false
    })
    expect(withoutCam.cam).toBeNull()
    const symTop = withoutCam.gameplay.y
    const symBot = OUTPUT_HEIGHT - (withoutCam.gameplay.y + withoutCam.gameplay.h)
    expect(Math.abs(symTop - symBot)).toBeLessThanOrEqual(2)

    // Wide Blur exposes significantly wider horizontal aspect than Full 9:16
    expect(getTargetAspect('wide-blur', 'gameplay', 1 / 3, 0.8)).toBeGreaterThan(
      getTargetAspect('full', 'gameplay', 1 / 3)
    )
    expect(getTargetAspect('wide-blur', 'gameplay', 1 / 3, 0.6)).toBeGreaterThan(
      getTargetAspect('wide-blur', 'gameplay', 1 / 3, 0.8)
    )
  })
})

describe('ffmpeg filter and argument generation', () => {
  it('generates vstack split filter targeting 1080x1920 with CFR fps step', () => {
    const layout = getDefaultLayout('split', 1920, 1080)
    const vf = buildVideoFilter(sampleClip, layout, 60)
    expect(vf).toContain('fps=60')
    expect(vf).toContain(`scale=${OUTPUT_WIDTH}:`)
    expect(vf).toContain('vstack=inputs=2')
  })

  it('generates LGPL-safe wide-blur filter with blurred background, tall gameplay, and optional top cam', () => {
    const withCamLayout = getDefaultLayout('wide-blur', 1920, 1080)
    const vfCam = buildVideoFilter(sampleClip, withCamLayout, 60)
    expect(vfCam).toContain('split=3[vbg][vgame][vcam]')
    expect(vfCam).toContain('gblur=sigma=12')
    const hdr = buildVideoFilter({ ...sampleClip, isHdr: true }, withCamLayout, 60)
    expect(hdr).toContain('crop=1080:1920,gblur=sigma=24')
    expect(hdr.indexOf('tonemap=')).toBeLessThan(hdr.indexOf('gblur='))
    expect(vfCam).toContain('scale=1080:1536')
    expect(vfCam).toContain('[bg][fg]overlay=0:')
    expect(vfCam).toContain('[mid][cam]overlay=')
    expect(vfCam).not.toContain('boxblur')

    const noCamLayout = { ...withCamLayout, wideBlurShowCam: false }
    const vfNoCam = buildVideoFilter(sampleClip, noCamLayout, 60)
    expect(vfNoCam).toContain('split=2[vbg][vgame]')
    expect(vfNoCam).toContain('gblur=sigma=12')
    expect(vfNoCam).not.toContain('[vcam]')
  })

  it('uses single-track aresample without double-mixing when only track 0 is enabled', () => {
    const audio = buildAudioFilter(2, [
      { audioIndex: 0, enabled: true, gain: 1 },
      { audioIndex: 1, enabled: false, gain: 1 }
    ])
    expect(audio.filter).toBe('[0:a:0]aresample=async=1,volume=1.000[aout]')
    expect(audio.filter).not.toContain('amix')
  })

  it('mixes multiple tracks cleanly when user enables both stems', () => {
    const audio = buildAudioFilter(2, [
      { audioIndex: 0, enabled: true, gain: 0.8 },
      { audioIndex: 1, enabled: true, gain: 1.2 }
    ])
    expect(audio.filter).toContain('amix=inputs=2')
    expect(audio.filter).toContain('aresample=async=1')
    expect(audio.filter).toMatch(/normalize=0,alimiter=[^,;]*latency=1\[aout\]$/)
  })

  it('builds complete export args with CFR mode and +faststart', () => {
    const args = buildExportArgs({
      clip: sampleClip,
      layout: getDefaultLayout('blur', 1920, 1080),
      trim: { startSec: 5, endSec: 25 },
      audioMix: [{ audioIndex: 0, enabled: true, gain: 1 }],
      settings: { fps: 60, bitrateMbps: 16 },
      encoder: 'h264_nvenc',
      outputPath: 'C:\\Clips\\valorant_ace_short.mp4'
    })
    expect(args).toContain('-fps_mode')
    expect(args).toContain('cfr')
    expect(args).toContain('h264_nvenc')
    expect(args).toContain('bt709')
    expect(args).toContain('+faststart')
    expect(args[args.length - 1]).toBe('C:\\Clips\\valorant_ace_short.mp4')
  })

  it.each([
    ['libopenh264', 30, 4, '4M'],
    ['libopenh264', 60, 21, '21M'],
    ['libopenh264', 120, 4, '2M'],
    ['libopenh264', 120, 21, '10.5M'],
    ['libopenh264', 120, 40, '20M'],
    ['h264_nvenc', 120, 21, '21M'],
    ['h264_amf', 120, 21, '21M'],
    ['h264_qsv', 120, 21, '21M'],
    ['h264_mf', 120, 21, '21M']
  ] as const)('requests the correct rate for %s at %i fps and %i Mbps', (encoder, fps, bitrateMbps, rate) => {
    const args = buildExportArgs({
      clip: { ...sampleClip, fps: 119.88 },
      layout: getDefaultLayout('full', 1920, 1080),
      trim: { startSec: 0, endSec: 10 },
      audioMix: [{ audioIndex: 0, enabled: true, gain: 1 }],
      settings: { fps, bitrateMbps },
      encoder,
      outputPath: 'short.mp4'
    })
    expect(args[args.indexOf('-b:v') + 1]).toBe(rate)
    expect(args[args.indexOf('-filter_complex') + 1]).toContain(`fps=${fps},`)
    expect(args[args.indexOf('-b:a') + 1]).toBe('192k')
  })

  it.each([30, 60, 120] as const)('cuts video and mixed audio on the same grid at %i fps', (fps) => {
    const args = buildExportArgs({
      clip: { ...sampleClip, fps: 120 },
      layout: getDefaultLayout('split', 1920, 1080),
      trim: {
        startSec: 5, endSec: 25,
        pauses: { audioIndex: 1, paddingSec: 1, cuts: [{ startSec: 7, endSec: 15 }] }
      },
      audioMix: [0, 1].map((audioIndex) => ({ audioIndex, enabled: true, gain: 1 })),
      settings: { fps, bitrateMbps: 16 },
      encoder: 'h264_nvenc',
      outputPath: 'short.mp4'
    })
    const graph = args[args.indexOf('-filter_complex') + 1]
    expect(graph).toContain(`fps=${fps},select='if(lt(n,${2 * fps}),1,if(lt(n,${10 * fps}),0,1))',setpts=N,split`)
    expect(graph).toContain('amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.794:attack=5:release=50:level=0:latency=1[aout];[aout]asetnsamples=n=1600')
    expect(graph).toContain("aselect='if(lt(n,60),1,if(lt(n,300),0,1))',asetpts=N/SR/TB[acut]")
    expect(args).toContain('[acut]')
  })

  it('inserts zscale + hable tone-mapping when source clip is HDR', () => {
    const hdrClip: ClipMetadata = { ...sampleClip, isHdr: true }
    const vf = buildVideoFilter(hdrClip, getDefaultLayout('split', 1920, 1080), 60)
    expect(vf).toContain('tonemap=tonemap=hable')
    expect(vf).toContain('zscale=t=bt709')

    const proxyArgs = buildProxyArgs({
      inputPath: hdrClip.filePath,
      outputPath: 'proxy.mp4',
      encoder: 'h264_qsv',
      hasAudio: true,
      isHdr: true
    })
    expect(proxyArgs.join(' ')).toContain('tonemap=tonemap=hable')
    expect(proxyArgs).toContain('bt709')
  })

  it('clamps low bitrates consistently so maxrate is never below target bitrate', () => {
    const flags = getEncoderFlags('h264_nvenc', { fps: 60, bitrateMbps: 1 })
    const bvIdx = flags.indexOf('-b:v')
    const maxIdx = flags.indexOf('-maxrate')
    expect(flags[bvIdx + 1]).toBe('4M')
    expect(parseInt(flags[maxIdx + 1], 10)).toBeGreaterThanOrEqual(4)
  })
})

describe('timecode and history', () => {
  it('keeps late audio defaults across trim undo and redo without adding an edit', () => {
    const initial = createHistory({ trim: 0, mix: 'first' })
    const edited = pushHistory(pushHistory(initial, { trim: 2, mix: 'first' }), { trim: 4, mix: 'first' })
    const ready = mapHistory(undoHistory(edited), (snap) => ({ ...snap, mix: 'recommended' }))
    expect(ready.present).toEqual({ trim: 2, mix: 'recommended' })
    expect(undoHistory(ready).present).toEqual({ trim: 0, mix: 'recommended' })
    expect(redoHistory(ready).present).toEqual({ trim: 4, mix: 'recommended' })
    expect(initial.present.mix).toBe('first')
  })

  it('formats tabular timecodes, >1h VOD durations, file sizes, and middle-truncated filenames', () => {
    expect(formatTimecode(65.42)).toBe('01:05.42')
    expect(formatTimecode(4810.5)).toBe('1:20:10.50')
    expect(formatCompactDuration(47)).toBe('0:47')
    expect(formatCompactDuration(4810)).toBe('1:20:10')
    expect(formatFileSize(12.4 * 1024 * 1024)).toBe('12.4 MB')
    expect(formatFileSize(1.25 * 1024 * 1024 * 1024)).toBe('1.25 GB')
    expect(middleTruncateFilename('short.mkv', 40)).toBe('short.mkv')
    const truncated = middleTruncateFilename(
      '2026-11-25_Valorant_Radiant_Clutch_Ace_FINAL_(revised)_v12_[OBS_MultiTrack_HDR].mkv',
      38
    )
    expect(truncated.endsWith('.mkv')).toBe(true)
    expect(truncated).toContain('…')
    expect(Array.from(truncated).length).toBeLessThanOrEqual(38)
    expect(clampTrimRange(40, 40.1, 42)).toEqual({ startSec: 40, endSec: 40.5 })
  })

  it('supports undo and redo cleanly', () => {
    let h = createHistory(1)
    h = pushHistory(h, 2)
    h = pushHistory(h, 3)
    h = undoHistory(h)
    expect(h.present).toBe(2)
    h = redoHistory(h)
    expect(h.present).toBe(3)
  })
})

describe('wave 2 reliability helpers', () => {
  it('builds deduplicated LGPL-safe encoder fallback chain sorting h264_mf before libopenh264', () => {
    expect(getFallbackEncoders('h264_nvenc', ['h264_nvenc', 'h264_qsv', 'h264_mf'])).toEqual([
      'h264_nvenc',
      'h264_qsv',
      'h264_mf'
    ])
    // Even if available list puts libopenh264 first, h264_mf is always tried before libopenh264
    expect(getFallbackEncoders('h264_nvenc', ['libopenh264', 'h264_mf', 'h264_nvenc'])).toEqual([
      'h264_nvenc',
      'h264_mf',
      'libopenh264'
    ])
    expect(getFallbackEncoders('h264_amf', ['h264_amf'])).toEqual(['h264_amf', 'h264_mf'])
    expect(getFallbackEncoders(null, [])).toEqual(['h264_mf'])
    expect(formatEncoderLabel('h264_mf')).toBe('Windows HW')
    expect(formatEncoderLabel('h264_nvenc')).toBe('NVENC')
  })

  it('classifies recoverable encoder failures vs non-encoder I/O and late errors', () => {
    expect(isRecoverableEncoderError('OpenEncodeSessionEx failed: out of memory', 0)).toBe(true)
    expect(isRecoverableEncoderError('Error while opening encoder for output stream #0:0', 0)).toBe(true)
    expect(isRecoverableEncoderError('FFmpeg exited with code 1', 2)).toBe(true)
    expect(isRecoverableEncoderError('FFmpeg exited with code 1', 85)).toBe(false)
    expect(isRecoverableEncoderError('No space left on device (ENOSPC)', 0)).toBe(false)
    expect(isRecoverableEncoderError('Export folder unavailable ("Z:\\Missing")', 0)).toBe(false)
    expect(isRecoverableEncoderError('CANCELLED', 0)).toBe(false)
    expect(isRecoverableEncoderError('Caption renderer failed: timeout', 0)).toBe(false)
    expect(isRecoverableEncoderError('FFmpeg build failed LGPL verification', 0)).toBe(false)
  })

  it('evicts oldest non-protected proxy cache files and stale part files to stay under cap', () => {
    const now = 10_000_000
    const victims = selectProxyFilesToEvict(
      [
        { path: 'C:\\tmp\\old.mp4', sizeBytes: 600, mtimeMs: now - 5000 },
        { path: 'C:\\tmp\\mid.mp4', sizeBytes: 500, mtimeMs: now - 3000 },
        { path: 'C:\\tmp\\active.mp4', sizeBytes: 700, mtimeMs: now - 9000 },
        { path: 'C:\\tmp\\orphan.part.mp4', sizeBytes: 100, mtimeMs: now - 3_600_000, isPartFile: true },
        { path: 'C:\\tmp\\fresh.part.mp4', sizeBytes: 100, mtimeMs: now - 10_000, isPartFile: true }
      ],
      1000,
      new Set(['C:\\tmp\\active.mp4']),
      now
    )
    expect(victims).toContain('C:\\tmp\\orphan.part.mp4')
    expect(victims).toContain('C:\\tmp\\old.mp4')
    expect(victims).toContain('C:\\tmp\\mid.mp4')
    expect(victims).not.toContain('C:\\tmp\\active.mp4')
    expect(victims).not.toContain('C:\\tmp\\fresh.part.mp4')
  })

  it('identifies transient Windows lock errors for export rename retry', () => {
    expect(isTransientRenameError({ code: 'EBUSY' })).toBe(true)
    expect(isTransientRenameError({ code: 'EPERM' })).toBe(true)
    expect(isTransientRenameError({ code: 'EACCES' })).toBe(true)
    expect(isTransientRenameError({ code: 'ENOENT' })).toBe(false)
    expect(isTransientRenameError(null)).toBe(false)
  })

  it('computes gain-weighted mixed waveforms cleanly', () => {
    const tracks = {
      0: [0.2, 0.8, 0.4],
      1: [0.9, 0.1, 0.2]
    }
    const mix = [
      { audioIndex: 0, enabled: true, gain: 0.5 },
      { audioIndex: 1, enabled: true, gain: 1.0 }
    ]
    const blended = computeMixedWaveform(tracks, mix, [0.1, 0.1, 0.1])
    expect(blended.length).toBe(3)
    expect(blended[0]).toBeGreaterThan(blended[2])

    const allMuted = computeMixedWaveform(
      tracks,
      [
        { audioIndex: 0, enabled: false, gain: 1 },
        { audioIndex: 1, enabled: false, gain: 1 }
      ],
      [0.5, 0.5, 0.5]
    )
    expect(allMuted).toEqual([0.06, 0.06, 0.06])
  })
})

describe('preview encoding', () => {
  it('keeps software previews at 30 fps and 5 Mbps', () => {
    const args = buildProxyArgs({ encoder: 'libopenh264', inputPath: 'in', outputPath: 'out', hasAudio: false })
    expect(args[args.indexOf('-vf') + 1]).toContain('fps=30,')
    expect(args[args.indexOf('-b:v') + 1]).toBe('5M')
  })

  it.each([
    ['h264_nvenc', 'p1', 'p4'],
    ['h264_amf', 'speed', 'balanced'],
    ['h264_qsv', 'veryfast', 'medium']
  ] as const)('uses the fast %s preset only for proxies', (encoder, fast, normal) => {
    const args = buildProxyArgs({ encoder, inputPath: 'in', outputPath: 'out', hasAudio: true })
    expect(args).toContain(fast)
    expect(getEncoderFlags(encoder, { fps: 60, bitrateMbps: 10 })).toContain(normal)
  })

  const stereo = {
    audioIndex: 0, streamIndex: 1, title: 'Mix', codec: 'aac',
    channels: 2, sampleRate: 48000, startTimeSec: 0
  }
  it('copies aligned stereo AAC and can force a retry with resampling', () => {
    expect(previewStemFlags(stereo, true)).toEqual(['-c:a', 'copy'])
    expect(previewStemFlags(stereo, false)).toContain('aresample=async=1')
  })
  it.each([{ channels: 1 }, { codec: 'opus' }, { startTimeSec: 0.1 }, { sampleRate: 96000 }])(
    'resamples incompatible tracks %o', (changes) => {
      expect(previewStemFlags({ ...stereo, ...changes }, true)).toContain('aresample=async=1')
    }
  )
})
