import { CUT_RATE, validPauseEdit } from './pauses'
import type {
  AudioMixEntry,
  AudioTrackInfo,
  ClipMetadata,
  ExportSettings,
  LayoutConfig,
  TrimRange,
  VideoEncoderId
} from './types'
import {
  BLUR_GBLUR_STEPS,
  OUTPUT_HEIGHT,
  OUTPUT_WIDTH,
  getBlurSigma,
  getPipDestRect,
  getSplitDimensions,
  getWideBlurLayoutRects,
  rectToEvenPixels
} from './layout'
import { getHudDestRect, getHudSourceRect } from './hud'

const HDR_TO_SDR_CHAIN =
  'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv'

const BT709_COLOR_TAGS = [
  '-color_primaries',
  'bt709',
  '-color_trc',
  'bt709',
  '-colorspace',
  'bt709'
]

export interface CaptionOverlaySpec {
  bandY: number
  bandHeight: number
}

/**
 * Classifies `ffmpeg -buildconf` output. Only returns 'gpl' when the forbidden configure flags
 * are actually present, so a check that could not run is never reported as a GPL build.
 */
export function classifyFfmpegBuildConf(buildConf: string): 'verified' | 'gpl' | 'unknown' {
  if (!buildConf || !/configuration:/i.test(buildConf)) return 'unknown'
  if (/--enable-gpl\b/.test(buildConf) || /--enable-nonfree\b/.test(buildConf)) return 'gpl'
  return 'verified'
}

const LGPL_FALLBACK_ORDER: VideoEncoderId[] = [
  'h264_nvenc',
  'h264_amf',
  'h264_qsv',
  'h264_mf',
  'libopenh264'
]

/**
 * Returns an ordered, deduplicated list of LGPL-safe H.264 encoders to try at runtime.
 * Always prioritizes `primary`, then remaining available encoders sorted by
 * `LGPL_FALLBACK_ORDER` (ensuring `h264_mf` always precedes `libopenh264`).
 */
export function getFallbackEncoders(
  primary: VideoEncoderId | null | undefined,
  available: VideoEncoderId[] = []
): VideoEncoderId[] {
  const ordered: VideoEncoderId[] = []
  const pushUnique = (enc: VideoEncoderId | null | undefined) => {
    if (!enc) return
    if (!LGPL_FALLBACK_ORDER.includes(enc)) return
    if (!ordered.includes(enc)) ordered.push(enc)
  }

  pushUnique(primary)
  const availableSet = new Set(available)
  for (const enc of LGPL_FALLBACK_ORDER) {
    if (availableSet.has(enc)) {
      pushUnique(enc)
    }
  }
  // Always ensure Windows Media Foundation (OS-provided, LGPL-safe) is in the fallback chain
  pushUnique('h264_mf')
  return ordered
}

/** Shown when the hidden caption window crashes or disconnects mid-export */
export const CAPTION_RENDERER_CRASH_MESSAGE =
  'Caption renderer stopped unexpectedly. Try exporting again, or turn captions off for this export.'

const NON_ENCODER_ERROR_RE =
  /\b(CANCELLED|ENOSPC|ENOENT|EACCES|EPERM|EBUSY|No space left|Read-only file system|Permission denied|No such file|Invalid data found|Caption renderer|Export folder unavailable|LGPL verification|GPL or non-free|checking its media engine)\b/i

const ENCODER_FAILURE_RE =
  /(Error while opening encoder|Could not open encoder|OpenEncodeSessionEx|No capable devices|Cannot load nvcuda|AMF failed|failed to create encoder|InitializeEncoder failed|Hardware device creation failed|Generic error in an external library|incompatible client key)/i

/**
 * Decides whether an FFmpeg failure should trigger a fallback to the next LGPL-safe encoder.
 * Never retries on cancellations, disk/path/permission errors, corrupt inputs, or late I/O failures.
 */
export function isRecoverableEncoderError(
  errorMessage: string,
  maxProgressPercent = 0
): boolean {
  if (!errorMessage) return false
  if (NON_ENCODER_ERROR_RE.test(errorMessage)) return false
  if (ENCODER_FAILURE_RE.test(errorMessage) && maxProgressPercent < 50) return true
  // If FFmpeg exited before meaningful encode progress without an I/O error, treat as encoder init failure
  return maxProgressPercent < 15
}

export function formatEncoderLabel(encoder: VideoEncoderId | null | undefined): string {
  switch (encoder) {
    case 'h264_nvenc':
      return 'NVENC'
    case 'h264_amf':
      return 'AMF'
    case 'h264_qsv':
      return 'Quick Sync'
    case 'h264_mf':
      return 'Windows HW'
    case 'libopenh264':
      return 'Software'
    default:
      return 'Auto'
  }
}

export function getEncoderFlags(encoder: VideoEncoderId, bitrateMbps: number, purpose: 'export' | 'proxy' = 'export'): string[] {
  const proxy = purpose === 'proxy'
  const clampedMbps = Math.max(4, Math.min(40, Math.round(bitrateMbps)))
  const br = `${clampedMbps}M`
  const maxRate = `${Math.round(clampedMbps * 1.35)}M`
  const bufSize = `${Math.round(clampedMbps * 2)}M`

  switch (encoder) {
    case 'h264_nvenc':
      // P4 keeps the configured bitrate and leaves more time for rendering at 60 fps.
      return ['-c:v', 'h264_nvenc', '-preset', proxy ? 'p1' : 'p4', '-rc', 'vbr', '-b:v', br, '-maxrate', maxRate, '-bufsize', bufSize, '-pix_fmt', 'yuv420p']
    case 'h264_amf':
      return ['-c:v', 'h264_amf', '-quality', proxy ? 'speed' : 'balanced', '-rc', 'vbr_peak', '-b:v', br, '-maxrate', maxRate, '-pix_fmt', 'yuv420p']
    case 'h264_qsv':
      return ['-c:v', 'h264_qsv', '-preset', proxy ? 'veryfast' : 'medium', '-b:v', br, '-maxrate', maxRate, '-pix_fmt', 'yuv420p']
    case 'h264_mf':
      return ['-c:v', 'h264_mf', '-b:v', br, '-pix_fmt', 'yuv420p']
    case 'libopenh264':
    default:
      return ['-c:v', 'libopenh264', '-b:v', br, '-pix_fmt', 'yuv420p']
  }
}

/** Per-track gain range shared by the volume slider, preview Web Audio graph, and export (0..200%) */
export function clampTrackGain(gain: number): number {
  return Number.isFinite(gain) ? Math.max(0, Math.min(2, gain)) : 1
}

/**
 * Builds the audio filter chain for multi-track OBS recordings without double-mixing.
 * Uses aresample=async=1 so VFR clips never drift out of sync.
 */
export function buildAudioFilter(
  audioTrackCount: number,
  audioMix: AudioMixEntry[],
  alignToCuts = false
): { filter: string | null; mapLabel: string | null } {
  if (audioTrackCount <= 0) {
    return { filter: null, mapLabel: null }
  }

  const active = audioMix.filter(
    (entry) => entry.enabled && entry.audioIndex >= 0 && entry.audioIndex < audioTrackCount
  )

  if (active.length === 0) {
    return { filter: null, mapLabel: null }
  }

  const resample = alignToCuts ? 'aresample=48000:async=1:first_pts=0' : 'aresample=async=1'
  if (active.length === 1) {
    const t = active[0]
    const gainStr = clampTrackGain(t.gain).toFixed(3)
    return {
      filter: `[0:a:${t.audioIndex}]${resample},volume=${gainStr}[aout]`,
      mapLabel: '[aout]'
    }
  }

  const prepParts = active.map((t, idx) => {
    const gainStr = clampTrackGain(t.gain).toFixed(3)
    return `[0:a:${t.audioIndex}]${resample},volume=${gainStr}[a${idx}]`
  })
  const inputs = active.map((_, idx) => `[a${idx}]`).join('')
  return {
    filter: `${prepParts.join(';')};${inputs}amix=inputs=${active.length}:duration=longest:normalize=0[aout]`,
    mapLabel: '[aout]'
  }
}

/**
 * Builds the deterministic FFmpeg video filter_complex for all 4 layout modes.
 * Coordinates come directly from `layout.ts` so preview and export match frame-for-frame.
 * Automatically tone-maps 10-bit HDR (ShadowPlay/OBS PQ/HLG) to BT.709 SDR.
 */
export function buildVideoFilter(
  clip: ClipMetadata,
  layout: LayoutConfig,
  targetFps: number,
  outputLabel = 'vout',
  afterFps = ''
): string {
  const prepStep = `fps=${targetFps}${afterFps}` + (clip.isHdr ? ',' + HDR_TO_SDR_CHAIN : '')
  const cutouts = layout.hudCutouts ?? []
  if (cutouts.length === 0) {
    return buildLayoutFilter(clip, layout, `[0:v]${prepStep},`, outputLabel)
  }

  // Each HUD cutout is cropped from the prepared source and laid over the finished layout
  const parts = [
    `[0:v]${prepStep},split=${cutouts.length + 1}[vsrc]${cutouts.map((_, i) => `[vhud${i}]`).join('')}`,
    buildLayoutFilter(clip, layout, '[vsrc]', 'vlayout')
  ]
  cutouts.forEach((cutout, i) => {
    const src = getHudSourceRect(cutout, clip.width, clip.height)
    const dest = getHudDestRect(cutout, clip.width, clip.height)
    const below = i === 0 ? 'vlayout' : `vstack${i - 1}`
    const last = i === cutouts.length - 1
    parts.push(
      `[vhud${i}]crop=${src.w}:${src.h}:${src.x}:${src.y},scale=${dest.w}:${dest.h}:flags=lanczos,setsar=1[hud${i}]`,
      `[${below}][hud${i}]overlay=${dest.x}:${dest.y}:shortest=1${last ? ',format=yuv420p' : ''}[${last ? outputLabel : `vstack${i}`}]`
    )
  })
  return parts.join(';')
}

function blurredBackground(strength: number, isHdr = false): string {
  // Keep the original sampling after tone mapping to preserve HDR color at edges.
  const divisor = isHdr ? 1 : 2
  const width = OUTPUT_WIDTH / divisor
  const height = OUTPUT_HEIGHT / divisor
  const sigma = getBlurSigma(strength) / divisor
  return [
    `[vbg]scale=${width}:${height}:force_original_aspect_ratio=increase`,
    `crop=${width}:${height}`,
    `gblur=sigma=${sigma}:steps=${BLUR_GBLUR_STEPS}`,
    ...(isHdr ? [] : [`scale=${OUTPUT_WIDTH}:${OUTPUT_HEIGHT}:flags=bicubic`]),
    'setsar=1[bg]'
  ].join(',')
}

/** The layout itself, reading from `input`: a filter prefix such as `[0:v]fps=60,` or `[vsrc]`. */
function buildLayoutFilter(
  clip: ClipMetadata,
  layout: LayoutConfig,
  input: string,
  outputLabel: string
): string {
  const scaleFlags = 'flags=lanczos'

  if (layout.mode === 'split') {
    const { topHeight, bottomHeight } = getSplitDimensions(layout.splitRatio)
    const cam = rectToEvenPixels(layout.facecamRect, clip.width, clip.height)
    const game = rectToEvenPixels(layout.gameplayRect, clip.width, clip.height)
    return [
      `${input}split=2[vcam][vgame]`,
      `[vcam]crop=${cam.w}:${cam.h}:${cam.x}:${cam.y},scale=${OUTPUT_WIDTH}:${topHeight}:${scaleFlags},setsar=1[top]`,
      `[vgame]crop=${game.w}:${game.h}:${game.x}:${game.y},scale=${OUTPUT_WIDTH}:${bottomHeight}:${scaleFlags},setsar=1[bot]`,
      `[top][bot]vstack=inputs=2,format=yuv420p[${outputLabel}]`
    ].join(';')
  }

  if (layout.mode === 'pip') {
    const game = rectToEvenPixels(layout.gameplayRect, clip.width, clip.height)
    const cam = rectToEvenPixels(layout.facecamRect, clip.width, clip.height)
    const pip = getPipDestRect(layout)
    return [
      `${input}split=2[vgame][vcam]`,
      `[vgame]crop=${game.w}:${game.h}:${game.x}:${game.y},scale=${OUTPUT_WIDTH}:${OUTPUT_HEIGHT}:${scaleFlags},setsar=1[base]`,
      `[vcam]crop=${cam.w}:${cam.h}:${cam.x}:${cam.y},scale=${pip.w}:${pip.h}:${scaleFlags},setsar=1[pip]`,
      `[base][pip]overlay=${pip.x}:${pip.y}:shortest=1,format=yuv420p[${outputLabel}]`
    ].join(';')
  }

  if (layout.mode === 'wide-blur') {
    const game = rectToEvenPixels(layout.gameplayRect, clip.width, clip.height)
    const { gameplay: fgRect, cam: camDest } = getWideBlurLayoutRects(layout)
    if (camDest) {
      const cam = rectToEvenPixels(layout.facecamRect, clip.width, clip.height)
      return [
        `${input}split=3[vbg][vgame][vcam]`,
        blurredBackground(layout.blurStrength, clip.isHdr),
        `[vgame]crop=${game.w}:${game.h}:${game.x}:${game.y},scale=${fgRect.w}:${fgRect.h}:${scaleFlags},setsar=1[fg]`,
        `[vcam]crop=${cam.w}:${cam.h}:${cam.x}:${cam.y},scale=${camDest.w}:${camDest.h}:${scaleFlags},setsar=1[cam]`,
        `[bg][fg]overlay=${fgRect.x}:${fgRect.y}:shortest=1[mid]`,
        `[mid][cam]overlay=${camDest.x}:${camDest.y}:shortest=1,format=yuv420p[${outputLabel}]`
      ].join(';')
    }
    return [
      `${input}split=2[vbg][vgame]`,
      blurredBackground(layout.blurStrength, clip.isHdr),
      `[vgame]crop=${game.w}:${game.h}:${game.x}:${game.y},scale=${fgRect.w}:${fgRect.h}:${scaleFlags},setsar=1[fg]`,
      `[bg][fg]overlay=${fgRect.x}:${fgRect.y}:shortest=1,format=yuv420p[${outputLabel}]`
    ].join(';')
  }

  if (layout.mode === 'blur') {
    const fit = clip.width * OUTPUT_HEIGHT < clip.height * OUTPUT_WIDTH
      ? '-2:' + OUTPUT_HEIGHT : OUTPUT_WIDTH + ':-2'
    return [
      `${input}split=2[vbg][vfg]`,
      blurredBackground(layout.blurStrength, clip.isHdr),
      `[vfg]scale=${fit}:${scaleFlags},setsar=1[fg]`,
      `[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p[${outputLabel}]`
    ].join(';')
  }

  // Full vertical crop
  const game = rectToEvenPixels(layout.gameplayRect, clip.width, clip.height)
  return `${input}crop=${game.w}:${game.h}:${game.x}:${game.y},scale=${OUTPUT_WIDTH}:${OUTPUT_HEIGHT}:${scaleFlags},setsar=1,format=yuv420p[${outputLabel}]`
}

/**
 * Full argument list for lossless-source Short export.
 * When `captionOverlay` is provided, reads a raw RGBA caption band from `pipe:0`,
 * converts it explicitly to BT.709 `yuva420p` (so highlight colors match preview),
 * and composites it with `overlay=0:bandY:eof_action=pass` (never `-shortest`).
 */
export function buildExportArgs(params: {
  clip: ClipMetadata
  layout: LayoutConfig
  trim: TrimRange
  audioMix: AudioMixEntry[]
  settings: ExportSettings
  encoder: VideoEncoderId
  outputPath: string
  captionOverlay?: CaptionOverlaySpec
}): string[] {
  const { clip, layout, trim, audioMix, settings, encoder, outputPath, captionOverlay } = params
  const duration = Math.max(0.1, trim.endSec - trim.startSec)
  if (trim.pauses && !validPauseEdit(trim.pauses, trim)) throw new Error('Invalid pause cuts.')
  const cuts = (trim.pauses?.cuts ?? []).map((cut) => ({
    start: Math.round((cut.startSec - trim.startSec) * CUT_RATE),
    end: Math.round((cut.endSec - trim.startSec) * CUT_RATE)
  }))
  // A flat product hits FFmpeg's expression depth limit on long lists of pauses.
  function keep(factor: number, low = 0, high = cuts.length): string {
    if (low >= high) return '1'
    const mid = Math.floor((low + high) / 2)
    const { start, end } = cuts[mid]
    const before = keep(factor, low, mid)
    const after = keep(factor, mid + 1, high)
    return `if(lt(n,${start * factor}),${before},if(lt(n,${end * factor}),0,${after}))`
  }
  const afterFps = cuts.length ? `,select='${keep(settings.fps / CUT_RATE)}',setpts=N` : ''
  const baseVideoFilter = buildVideoFilter(
    clip,
    layout,
    settings.fps,
    captionOverlay ? 'vbase' : 'vout',
    afterFps
  )

  const videoFilter = captionOverlay
    ? `${baseVideoFilter};[vbase]setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv[vbase709];[1:v]scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuva420p[cap];[vbase709][cap]overlay=0:${captionOverlay.bandY}:eof_action=pass,format=yuv420p[vout]`
    : baseVideoFilter

  const audio = buildAudioFilter(clip.audioTracks.length, audioMix, cuts.length > 0)
  if (cuts.length && audio.filter) {
    // One audio block per cut grid frame. Fade only the 5 ms on each side of a join.
    const samples = 48000 / CUT_RATE
    const fades = cuts.flatMap(({ start, end }) => [
      `afade=t=out:ss=${start * samples - 240}:ns=240:enable='eq(n,${start - 1})'`,
      `afade=t=in:ss=${end * samples}:ns=240:enable='eq(n,${end})'`
    ])
    audio.filter += `;[aout]asetnsamples=n=${samples}:p=0,${fades.join(',')},aselect='${keep(1)}',asetpts=N/SR/TB[acut]`
    audio.mapLabel = '[acut]'
  }
  const filterComplex = audio.filter ? `${videoFilter};${audio.filter}` : videoFilter

  const args: string[] = [
    '-y',
    '-hide_banner',
    '-nostats',
    '-progress',
    'pipe:1',
    '-ss',
    trim.startSec.toFixed(6),
    '-t',
    duration.toFixed(6),
    '-i',
    clip.filePath
  ]

  if (captionOverlay) {
    args.push(
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      `${OUTPUT_WIDTH}x${captionOverlay.bandHeight}`,
      '-r',
      String(settings.fps),
      '-i',
      'pipe:0'
    )
  }

  args.push('-filter_complex', filterComplex, '-map', '[vout]')

  if (audio.mapLabel) {
    args.push('-map', audio.mapLabel)
  }

  args.push(
    '-fps_mode',
    'cfr',
    ...getEncoderFlags(encoder, settings.bitrateMbps),
    ...BT709_COLOR_TAGS
  )

  if (audio.mapLabel) {
    args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2')
  } else {
    args.push('-an')
  }

  args.push('-movflags', '+faststart', outputPath)
  return args
}

export const PROXY_FPS = 30

/**
 * Fast 720p CFR short-GOP H.264 proxy for silky-smooth scrubbing on ANY raw gamer clip
 * (.mkv, HEVC, AV1, HDR, VFR, multi-track OBS).
 */
export function buildProxyArgs(params: {
  inputPath: string
  outputPath: string
  encoder: VideoEncoderId
  hasAudio: boolean
  isHdr?: boolean
}): string[] {
  const { inputPath, outputPath, encoder, hasAudio, isHdr } = params
  const vf = isHdr
    ? `fps=${PROXY_FPS},${HDR_TO_SDR_CHAIN},scale=-2:720:flags=bilinear,format=yuv420p`
    : `fps=${PROXY_FPS},scale=-2:720:flags=bilinear,format=yuv420p`

  return previewArgs(inputPath, outputPath, hasAudio, [
    '-vf',
    vf,
    '-fps_mode',
    'cfr',
    '-g',
    '15',
    '-bf',
    '0',
    ...getEncoderFlags(encoder, 5, 'proxy'),
    ...BT709_COLOR_TAGS
  ])
}

export function buildCopyProxyArgs(inputPath: string, outputPath: string, hasAudio: boolean): string[] {
  return previewArgs(inputPath, outputPath, hasAudio, ['-c:v', 'copy'])
}

function previewArgs(input: string, outputPath: string, hasAudio: boolean, video: string[]): string[] {
  const args = ['-y', '-hide_banner', '-nostats', '-progress', 'pipe:1', '-i', input, ...video]
  if (hasAudio) {
    args.push('-map', '0:v:0', '-map', '0:a:0', '-c:a', 'aac', '-b:a', '128k', '-ac', '2')
  } else {
    args.push('-map', '0:v:0', '-an')
  }

  args.push('-movflags', '+faststart', outputPath)
  return args
}

export function previewStemFlags(track: AudioTrackInfo, allowCopy: boolean): string[] {
  // Keep the resampler for tracks with an offset or an unusual channel layout.
  if (
    allowCopy && track.codec === 'aac' && track.channels === 2 &&
    track.startTimeSec === 0 && [44100, 48000].includes(track.sampleRate)
  ) {
    return ['-c:a', 'copy']
  }
  return ['-af', 'aresample=async=1', '-c:a', 'aac', '-b:a', '96k', '-ac', '2']
}
