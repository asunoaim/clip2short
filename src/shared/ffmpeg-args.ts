import { mixNeedsLimiter } from './audio-analysis'
import { EXPORT_AUDIO_KBPS, videoMbps } from './quality'
import { CUT_RATE, validPauseEdit } from './pauses'
import type { AudioMixEntry, AudioTrackInfo, ClipMetadata, ColorDefaults, ExportSettings, LayoutConfig, PixelRect, TrimRange, VideoEncoderId } from './types'
import { BLUR_GBLUR_STEPS, OUTPUT_HEIGHT, OUTPUT_WIDTH, clamp, getBlurSigma, getPipDestRect, getSplitDimensions, getWideBlurLayoutRects, rectToEvenPixels } from './layout'
import { getHudDestRect, getHudSourceRect } from './hud'

const HDR_TO_SDR_CHAIN =
  'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv'
const BT709_COLOR_TAGS = ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709']
// Converts BT.601 and full-range pictures. Pictures that already match pass through untouched.
const TO_BT709 = 'scale=out_color_matrix=bt709:out_range=tv'
const PROGRESS_HEAD = ['-y', '-hide_banner', '-nostats', '-progress', 'pipe:1']
const OPENH264_MAX_FPS = 60

export interface CaptionOverlaySpec {
  bandY: number
  bandHeight: number
}

export function classifyFfmpegBuildConf(buildConf: string): 'verified' | 'gpl' | 'unknown' {
  if (!buildConf || !/configuration:/i.test(buildConf)) return 'unknown'
  return /--enable-(?:gpl|nonfree)\b/.test(buildConf) ? 'gpl' : 'verified'
}

export const LGPL_FALLBACK_ORDER: VideoEncoderId[] = ['h264_nvenc', 'h264_amf', 'h264_qsv', 'h264_mf', 'libopenh264']

export function getFallbackEncoders(
  primary: VideoEncoderId | null | undefined,
  available: VideoEncoderId[] = []
): VideoEncoderId[] {
  const ordered: VideoEncoderId[] = []
  const push = (enc: VideoEncoderId | null | undefined) => {
    if (enc && LGPL_FALLBACK_ORDER.includes(enc) && !ordered.includes(enc)) ordered.push(enc)
  }
  push(primary)
  const availableSet = new Set(available)
  for (const enc of LGPL_FALLBACK_ORDER) if (availableSet.has(enc)) push(enc)
  push('h264_mf')
  return ordered
}

export const CAPTION_RENDERER_CRASH_MESSAGE =
  'Caption renderer stopped unexpectedly. Try exporting again, or turn captions off for this export.'

const NON_ENCODER_ERROR_RE =
  /SOURCE_CHANGED|SOURCE_UNREADABLE|\b(CANCELLED|ENOSPC|ENOENT|EACCES|EPERM|EBUSY|No space left|Read-only file system|Permission denied|No such file|Invalid data found|Caption renderer|Export folder unavailable|LGPL verification|GPL or non-free|checking its media engine)\b/i

const ENCODER_FAILURE_RE =
  /(Error while opening encoder|Could not open encoder|OpenEncodeSessionEx|No capable devices|Cannot load nvcuda|AMF failed|failed to create encoder|InitializeEncoder failed|Hardware device creation failed|Generic error in an external library|incompatible client key)/i

export function isRecoverableEncoderError(errorMessage: string, maxProgressPercent = 0): boolean {
  if (!errorMessage || NON_ENCODER_ERROR_RE.test(errorMessage)) return false
  return (ENCODER_FAILURE_RE.test(errorMessage) && maxProgressPercent < 50) || maxProgressPercent < 15
}

const ENCODER_LABELS: Record<VideoEncoderId, string> = {
  h264_nvenc: 'NVENC',
  h264_amf: 'AMF',
  h264_qsv: 'Quick Sync',
  h264_mf: 'Windows HW',
  libopenh264: 'Software'
}

export function formatEncoderLabel(encoder: VideoEncoderId | null | undefined): string {
  return (encoder && ENCODER_LABELS[encoder]) || 'Auto'
}

export function getEncoderFlags(
  encoder: VideoEncoderId,
  { bitrateMbps, fps }: Pick<ExportSettings, 'bitrateMbps' | 'fps'>,
  purpose: 'export' | 'proxy' = 'export'
): string[] {
  const proxy = purpose === 'proxy'
  const codec = LGPL_FALLBACK_ORDER.includes(encoder) ? encoder : 'libopenh264'
  const mbps = videoMbps(bitrateMbps)
  // OpenH264 budgets bits per frame at up to 60 fps, but encodes every frame we send.
  // Scale after rounding the user's target so odd rates keep their half-Mbps precision.
  const encoderMbps = codec === 'libopenh264' && fps > OPENH264_MAX_FPS
    ? mbps * OPENH264_MAX_FPS / fps
    : mbps
  const br = `${encoderMbps}M`
  const maxRate = `${Math.round(mbps * 1.35)}M`
  const extra =
    encoder === 'h264_nvenc' ? ['-preset', proxy ? 'p1' : 'p4', '-rc', 'vbr', '-b:v', br, '-maxrate', maxRate, '-bufsize', `${Math.round(mbps * 2)}M`]
    : encoder === 'h264_amf' ? ['-quality', proxy ? 'speed' : 'balanced', '-rc', 'vbr_peak', '-b:v', br, '-maxrate', maxRate]
    : encoder === 'h264_qsv' ? ['-preset', proxy ? 'veryfast' : 'medium', '-b:v', br, '-maxrate', maxRate]
    : ['-b:v', br]
  return ['-c:v', codec, ...extra, '-pix_fmt', 'yuv420p']
}

export function clampTrackGain(gain: number): number {
  return Number.isFinite(gain) ? clamp(gain, 0, 2) : 1
}

export function exportAudioTracks(audioTrackCount: number, audioMix: AudioMixEntry[]) {
  return audioMix.filter((e) => e.enabled && e.audioIndex >= 0 && e.audioIndex < audioTrackCount)
}

// AAC can overshoot the samples it was given, so stay 2 dB below full scale.
// `latency=1` removes the look-ahead delay and keeps sound in sync.
const PEAK_LIMITER = 'alimiter=limit=0.794:attack=5:release=50:level=0:latency=1'

export function buildAudioFilter(
  audioTrackCount: number,
  audioMix: AudioMixEntry[],
  alignToCuts = false
): { filter: string | null; mapLabel: string | null } {
  const active = exportAudioTracks(audioTrackCount, audioMix)
  if (!active.length) return { filter: null, mapLabel: null }

  const resample = alignToCuts ? 'aresample=48000:async=1:first_pts=0' : 'aresample=async=1'
  const trackChain = (t: AudioMixEntry, after = '', label = 'aout') =>
    `[0:a:${t.audioIndex}]${resample},volume=${clampTrackGain(t.gain).toFixed(3)}${after}[${label}]`

  const limiter = mixNeedsLimiter(active) ? `,${PEAK_LIMITER}` : ''
  if (active.length === 1) return { filter: trackChain(active[0], limiter), mapLabel: '[aout]' }
  const prep = active.map((t, i) => trackChain(t, '', `a${i}`)).join(';')
  const inputs = active.map((_, i) => `[a${i}]`).join('')
  return { filter: `${prep};${inputs}amix=inputs=${active.length}:duration=longest:normalize=0${limiter}[aout]`, mapLabel: '[aout]' }
}

const cropScale = (r: PixelRect, w: number, h: number) =>
  `crop=${r.w}:${r.h}:${r.x}:${r.y},scale=${w}:${h}:flags=lanczos,setsar=1`

// FFmpeg would treat an untagged HD picture as BT.601 and shift its colours.
function fillColorTags(defaults?: ColorDefaults): string {
  const tags = Object.entries(defaults ?? {}).map(([key, value]) => `${key}=${value}`)
  return tags.length ? `setparams=${tags.join(':')},` : ''
}

export function buildVideoFilter(
  clip: ClipMetadata,
  layout: LayoutConfig,
  targetFps: number,
  outputLabel = 'vout',
  afterFps = ''
): string {
  const squarePixels = clip.nonSquarePixels ? `scale=${clip.width}:${clip.height}:flags=lanczos,setsar=1,` : ''
  const prepStep = `${fillColorTags(clip.colorDefaults)}${squarePixels}fps=${targetFps}${afterFps}` + (clip.isHdr ? ',' + HDR_TO_SDR_CHAIN : '')
  const cutouts = layout.hudCutouts ?? []
  if (!cutouts.length) return buildLayoutFilter(clip, layout, `[0:v]${prepStep},`, outputLabel)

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
      `[vhud${i}]${cropScale(src, dest.w, dest.h)}[hud${i}]`,
      `[${below}][hud${i}]overlay=${dest.x}:${dest.y}:shortest=1${last ? ',format=yuv420p' : ''}[${last ? outputLabel : `vstack${i}`}]`
    )
  })
  return parts.join(';')
}

function blurredBackground(strength: number, isHdr = false): string {
  const divisor = isHdr ? 1 : 2
  const width = OUTPUT_WIDTH / divisor
  const height = OUTPUT_HEIGHT / divisor
  return [
    `[vbg]scale=${width}:${height}:force_original_aspect_ratio=increase`,
    `crop=${width}:${height}`,
    `gblur=sigma=${getBlurSigma(strength) / divisor}:steps=${BLUR_GBLUR_STEPS}`,
    ...(isHdr ? [] : [`scale=${OUTPUT_WIDTH}:${OUTPUT_HEIGHT}:flags=bicubic`]),
    'setsar=1[bg]'
  ].join(',')
}

function buildLayoutFilter(clip: ClipMetadata, layout: LayoutConfig, input: string, outputLabel: string): string {
  if (layout.mode === 'split') {
    const { topHeight, bottomHeight } = getSplitDimensions(layout.splitRatio)
    const cam = rectToEvenPixels(layout.facecamRect, clip.width, clip.height)
    const game = rectToEvenPixels(layout.gameplayRect, clip.width, clip.height)
    return [
      `${input}split=2[vcam][vgame]`,
      `[vcam]${cropScale(cam, OUTPUT_WIDTH, topHeight)}[top]`,
      `[vgame]${cropScale(game, OUTPUT_WIDTH, bottomHeight)}[bot]`,
      `[top][bot]vstack=inputs=2,format=yuv420p[${outputLabel}]`
    ].join(';')
  }

  if (layout.mode === 'pip') {
    const game = rectToEvenPixels(layout.gameplayRect, clip.width, clip.height)
    const cam = rectToEvenPixels(layout.facecamRect, clip.width, clip.height)
    const pip = getPipDestRect(layout)
    return [
      `${input}split=2[vgame][vcam]`,
      `[vgame]${cropScale(game, OUTPUT_WIDTH, OUTPUT_HEIGHT)}[base]`,
      `[vcam]${cropScale(cam, pip.w, pip.h)}[pip]`,
      `[base][pip]overlay=${pip.x}:${pip.y}:shortest=1,format=yuv420p[${outputLabel}]`
    ].join(';')
  }

  if (layout.mode === 'wide-blur') {
    const game = rectToEvenPixels(layout.gameplayRect, clip.width, clip.height)
    const { gameplay: fgRect, cam: camDest } = getWideBlurLayoutRects(layout)
    const parts = [
      `${input}split=${camDest ? 3 : 2}[vbg][vgame]${camDest ? '[vcam]' : ''}`,
      blurredBackground(layout.blurStrength, clip.isHdr),
      `[vgame]${cropScale(game, fgRect.w, fgRect.h)}[fg]`
    ]
    if (camDest) {
      const cam = rectToEvenPixels(layout.facecamRect, clip.width, clip.height)
      parts.push(
        `[vcam]${cropScale(cam, camDest.w, camDest.h)}[cam]`,
        `[bg][fg]overlay=${fgRect.x}:${fgRect.y}:shortest=1[mid]`,
        `[mid][cam]overlay=${camDest.x}:${camDest.y}:shortest=1,format=yuv420p[${outputLabel}]`
      )
    } else {
      parts.push(`[bg][fg]overlay=${fgRect.x}:${fgRect.y}:shortest=1,format=yuv420p[${outputLabel}]`)
    }
    return parts.join(';')
  }

  if (layout.mode === 'blur') {
    const fit = clip.width * OUTPUT_HEIGHT < clip.height * OUTPUT_WIDTH ? `-2:${OUTPUT_HEIGHT}` : `${OUTPUT_WIDTH}:-2`
    return [
      `${input}split=2[vbg][vfg]`,
      blurredBackground(layout.blurStrength, clip.isHdr),
      `[vfg]scale=${fit}:flags=lanczos,setsar=1[fg]`,
      `[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p[${outputLabel}]`
    ].join(';')
  }

  const game = rectToEvenPixels(layout.gameplayRect, clip.width, clip.height)
  return `${input}${cropScale(game, OUTPUT_WIDTH, OUTPUT_HEIGHT)},format=yuv420p[${outputLabel}]`
}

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
  // Balanced tree avoids FFmpeg's expression depth limit on long pause lists.
  function keep(factor: number, low = 0, high = cuts.length): string {
    if (low >= high) return '1'
    const mid = Math.floor((low + high) / 2)
    const { start, end } = cuts[mid]
    return `if(lt(n,${start * factor}),${keep(factor, low, mid)},if(lt(n,${end * factor}),0,${keep(factor, mid + 1, high)}))`
  }
  const afterFps = cuts.length ? `,select='${keep(settings.fps / CUT_RATE)}',setpts=N` : ''
  const baseVideoFilter = buildVideoFilter(clip, layout, settings.fps, 'vbase', afterFps)
  const videoFilter = captionOverlay
    ? `${baseVideoFilter};[vbase]${TO_BT709}[vbase709];[1:v]scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuva420p[cap];[vbase709][cap]overlay=0:${captionOverlay.bandY}:eof_action=pass,format=yuv420p[vout]`
    : `${baseVideoFilter};[vbase]${TO_BT709},format=yuv420p[vout]`

  const audio = buildAudioFilter(clip.audioTracks.length, audioMix, cuts.length > 0)
  if (cuts.length && audio.filter) {
    const samples = 48000 / CUT_RATE
    const fades = cuts.flatMap(({ start, end }) => [
      `afade=t=out:ss=${start * samples - 240}:ns=240:enable='eq(n,${start - 1})'`,
      `afade=t=in:ss=${end * samples}:ns=240:enable='eq(n,${end})'`
    ])
    audio.filter += `;[aout]asetnsamples=n=${samples}:p=0,${fades.join(',')},aselect='${keep(1)}',asetpts=N/SR/TB[acut]`
    audio.mapLabel = '[acut]'
  }

  return [
    ...PROGRESS_HEAD,
    '-ss', trim.startSec.toFixed(6), '-t', duration.toFixed(6), '-i', clip.filePath,
    ...(captionOverlay ? ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${OUTPUT_WIDTH}x${captionOverlay.bandHeight}`, '-r', String(settings.fps), '-i', 'pipe:0'] : []),
    '-filter_complex', audio.filter ? `${videoFilter};${audio.filter}` : videoFilter,
    '-map', '[vout]',
    ...(audio.mapLabel ? ['-map', audio.mapLabel] : []),
    '-fps_mode', 'cfr',
    ...getEncoderFlags(encoder, settings),
    ...BT709_COLOR_TAGS,
    ...(audio.mapLabel ? ['-c:a', 'aac', '-b:a', `${EXPORT_AUDIO_KBPS}k`, '-ar', '48000', '-ac', '2'] : ['-an']),
    // By default FFmpeg copies the recording's location, title, comments and chapters.
    '-map_metadata', '-1', '-map_chapters', '-1',
    '-movflags', '+faststart', outputPath
  ]
}

export const PROXY_FPS = 30

export function buildProxyArgs(params: {
  inputPath: string
  outputPath: string
  encoder: VideoEncoderId
  hasAudio: boolean
  isHdr?: boolean
  colorDefaults?: ColorDefaults
  /** Set to the shown size when the file stores stretched pixels */
  resizeTo?: { width: number; height: number }
}): string[] {
  const { inputPath, outputPath, encoder, hasAudio, isHdr, colorDefaults, resizeTo } = params
  const width = resizeTo ? 2 * Math.round(360 * resizeTo.width / resizeTo.height) : -2
  const vf = `${fillColorTags(colorDefaults)}fps=${PROXY_FPS},${isHdr ? HDR_TO_SDR_CHAIN + ',' : ''}scale=${width}:720:flags=bilinear,${resizeTo ? 'setsar=1,' : ''}format=yuv420p`
  return previewArgs(inputPath, outputPath, hasAudio, [
    '-vf', vf, '-fps_mode', 'cfr', '-g', '15', '-bf', '0',
    ...getEncoderFlags(encoder, { fps: PROXY_FPS, bitrateMbps: 5 }, 'proxy'), ...BT709_COLOR_TAGS
  ])
}

export function buildCopyProxyArgs(inputPath: string, outputPath: string, hasAudio: boolean): string[] {
  return previewArgs(inputPath, outputPath, hasAudio, ['-c:v', 'copy'])
}

function previewArgs(input: string, outputPath: string, hasAudio: boolean, video: string[]): string[] {
  return [
    ...PROGRESS_HEAD, '-i', input, ...video, '-map', '0:v:0',
    ...(hasAudio ? ['-map', '0:a:0', '-c:a', 'aac', '-b:a', '128k', '-ac', '2'] : ['-an']),
    '-movflags', '+faststart', outputPath
  ]
}

export function previewStemFlags(track: AudioTrackInfo, allowCopy: boolean): string[] {
  if (
    allowCopy && track.codec === 'aac' && track.channels === 2 &&
    track.startTimeSec === 0 && [44100, 48000].includes(track.sampleRate)
  ) {
    return ['-c:a', 'copy']
  }
  return ['-af', 'aresample=async=1', '-c:a', 'aac', '-b:a', '96k', '-ac', '2']
}
