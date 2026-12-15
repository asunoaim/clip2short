import type { PreviewStream } from './preview-copy'

interface FfprobeStream extends PreviewStream {
  index: number
  codec_type?: string
  channels?: number
  sample_rate?: string
  tags?: Record<string, string>
}

export interface FfprobeOutput {
  streams?: FfprobeStream[]
  format?: { duration?: string; bit_rate?: string }
  packets?: { stream_index: number; size?: string; duration_time?: string }[]
}

function positive(value?: string) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : undefined
}

function streamRate(stream: FfprobeStream) {
  return positive(stream.bit_rate) ?? positive(stream.tags?.BPS) ?? positive(stream.tags?.['BPS-eng'])
}

function sampledAudioRate(packets: FfprobeOutput['packets'], index: number) {
  let bits = 0
  let seconds = 0
  for (const packet of packets ?? []) {
    if (packet.stream_index !== index) continue
    const size = positive(packet.size)
    const duration = positive(packet.duration_time)
    if (!size || !duration) continue
    bits += size * 8
    seconds += duration
  }
  return seconds >= 0.25 ? bits / seconds : undefined
}

/** Use the whole recording's average. Subtract every sound track when only the total is known. */
export function sourceVideoBitrate({ streams = [], format, packets }: FfprobeOutput, bytes: number) {
  const video = streams.find(s => s.codec_type === 'video')
  if (!video) return undefined
  const direct = streamRate(video)
  if (direct) return direct

  const duration = positive(format?.duration)
  let rate = positive(format?.bit_rate) ?? (duration ? bytes * 8 / duration : 0)
  for (const stream of streams) {
    if (stream === video) continue
    if (stream.codec_type !== 'audio') return undefined
    const audio = streamRate(stream) ?? sampledAudioRate(packets, stream.index)
    if (!audio) return undefined
    rate -= audio
  }
  return Number.isFinite(rate) && rate > 0 ? Math.round(rate) : undefined
}
