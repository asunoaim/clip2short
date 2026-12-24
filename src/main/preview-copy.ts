export const COPY_BYTE_LIMIT = 400_000_000

/** Fields from ffprobe used to rule out unsafe or expensive preview copies. */
export interface PreviewStream {
  codec_name?: string
  profile?: string
  width?: number
  height?: number
  sample_aspect_ratio?: string
  pix_fmt?: string
  field_order?: string
  color_range?: string
  color_space?: string
  color_transfer?: string
  color_primaries?: string
  bit_rate?: string
  start_time?: string
  avg_frame_rate?: string
  r_frame_rate?: string
  time_base?: string
  nb_frames?: string
  side_data_list?: unknown[]
}

export interface CopyTiming {
  frames: number
  ticksPerFrame: number
  fps: number
}

function ratio(value?: string): number {
  const match = /^(\d+)\/(\d+)$/.exec(value ?? '')
  return match ? Number(match[1]) / Number(match[2]) : NaN
}

/** Width of one stored pixel relative to its height. Tiny rounding differences count as square. */
export function pixelShape(video: PreviewStream): number {
  const [w, h] = (video.sample_aspect_ratio ?? '').split(':').map(Number)
  return w > 0 && h > 0 && Math.abs(w / h - 1) > 0.01 ? w / h : 1
}

export function previewCopyTiming(video: PreviewStream, bytes: number): CopyTiming | undefined {
  const bitrate = Number(video.bit_rate)
  const fps = ratio(video.avg_frame_rate)
  const frames = Number(video.nb_frames)
  const ticksPerFrame = 1 / (ratio(video.time_base) * fps)
  const tags = [video.color_space, video.color_transfer, video.color_primaries]
  if (
    !(bytes > 0 && bytes < COPY_BYTE_LIMIT && bitrate > 0 && bitrate < 25_000_000) ||
    video.codec_name !== 'h264' || video.pix_fmt !== 'yuv420p' ||
    !['Constrained Baseline', 'Baseline', 'Main', 'High'].includes(video.profile ?? '') ||
    video.field_order !== 'progressive' || video.color_range !== 'tv' ||
    tags.some((tag) => tag !== undefined && tag !== 'unknown' && tag !== 'bt709') ||
    video.side_data_list?.length || pixelShape(video) !== 1 || Number(video.start_time) !== 0 ||
    !(video.width && video.width > 0 && video.width <= 1920) ||
    !(video.height && video.height > 0 && video.height <= 1080) ||
    !(fps >= 10 && fps <= 60 && fps === ratio(video.r_frame_rate)) ||
    !Number.isSafeInteger(frames) || frames < 2 || frames > 180_000 ||
    !(ticksPerFrame >= 1 && Math.abs(ticksPerFrame - Math.round(ticksPerFrame)) < 1e-7)
  ) return undefined
  return { frames, fps, ticksPerFrame: Math.round(ticksPerFrame) }
}

/** Decode order may differ from presentation order. Check every presentation slot once. */
export function hasSeekableCadence(csv: string, timing: CopyTiming): boolean {
  const { frames, fps, ticksPerFrame } = timing
  const lines = csv.trim().split(/\r?\n/)
  if (lines.length !== frames) return false
  const slots = new Uint8Array(frames)
  for (const line of lines) {
    const packet = /^(\d+),(\d+),(K|_)__$/.exec(line)
    if (!packet || Number(packet[2]) !== ticksPerFrame) return false
    const index = Number(packet[1]) / ticksPerFrame
    if (!Number.isInteger(index) || index >= frames || slots[index]) return false
    slots[index] = packet[3] === 'K' ? 2 : 1
  }
  if (slots[0] !== 2) return false
  let lastKey = 0
  for (let i = 1; i < frames; i++) {
    if (i - lastKey > fps) return false
    if (slots[i] === 2) lastKey = i
  }
  return frames - lastKey <= fps
}
