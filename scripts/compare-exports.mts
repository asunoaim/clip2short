// Local diagnostic for two short MP4 exports. Keep paths, tags and media out of the report.
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

class ComparisonError extends Error {}

export function runMediaTool(name: 'ffprobe' | 'ffmpeg', args: string[]) {
  const binary = process.platform === 'win32' ? resolve('vendor/ffmpeg/bin', name + '.exe') : name
  return execFileSync(binary, ['-v', 'error', ...args], {
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 180_000, stdio: 'pipe'
  })
}

// Descend only into boxes whose payload consists entirely of child boxes.
// Keep sample descriptions, tags and unfamiliar formats as opaque bytes.
const containers = new Set(['moov', 'trak', 'mdia', 'minf', 'dinf', 'stbl', 'edts', 'mvex', 'moof', 'traf', 'udta'])

function boxes(file: Buffer) {
  const entries = new Map<string, Buffer>()
  function visit(bytes: Buffer, parent: string, depth: number) {
    const counts = new Map<string, number>()
    for (let pos = 0; pos < bytes.length;) {
      const remaining = bytes.length - pos
      if (remaining < 8 || depth > 12 || entries.size >= 4096) throw new ComparisonError('Unsupported MP4 structure')
      const size = bytes.readUInt32BE(pos)
      const header = size === 1 ? 16 : 8
      if (remaining < header) throw new ComparisonError('Truncated MP4 header')
      const length = size === 1 ? Number(bytes.readBigUInt64BE(pos + 8)) : size || remaining
      if (length < header || length > remaining) throw new ComparisonError('Invalid MP4 box size')
      const type = bytes.toString('latin1', pos + 4, pos + 8)
      const occurrence = (counts.get(type) ?? 0) + 1
      counts.set(type, occurrence)
      const path = parent + type + (occurrence > 1 ? '[' + occurrence + ']' : '')
      // Compare container headers separately so one changed field doesn't flag every ancestor.
      if (containers.has(type)) {
        entries.set(path, bytes.subarray(pos, pos + header))
        visit(bytes.subarray(pos + header, pos + length), path + '/', depth + 1)
      } else {
        entries.set(path, bytes.subarray(pos, pos + length))
      }
      pos += length
    }
  }
  visit(file, '', 0)
  return entries
}

export function compareBoxes(before: Buffer, after: Buffer) {
  const a = boxes(before)
  const b = boxes(after)
  const changed: string[] = []
  for (const [path, data] of a) {
    const other = b.get(path)
    if (other && !data.equals(other)) changed.push(path)
  }
  return {
    identicalFile: before.equals(after),
    added: [...b.keys()].filter(path => !a.has(path)),
    removed: [...a.keys()].filter(path => !b.has(path)),
    changed,
    reordered: !isDeepStrictEqual([...a.keys()].filter(key => b.has(key)), [...b.keys()].filter(key => a.has(key)))
  }
}

interface Packet {
  stream_index: number
  pts_time?: string
  dts_time?: string
  duration_time?: string
  size: string
  flags: string
  data_hash: string
}

interface Stream {
  index: number
  codec_type: string
  width?: number
  height?: number
  avg_frame_rate: string
  time_base: string
  sample_rate?: string
  extradata_hash?: string
}

export function inspectExport(file: string) {
  const input = ['-protocol_whitelist', 'file', '-f', 'mov', '-i', resolve(file)]
  const { streams, packets }: { streams: Stream[], packets: Packet[] } = JSON.parse(runMediaTool('ffprobe', [
    '-show_data_hash', 'sha256', '-show_entries', [
      'stream=index,codec_type,codec_name,profile,level,width,height,pix_fmt,color_space,color_range,' +
        'color_primaries,color_transfer,avg_frame_rate,time_base,start_time,duration,bit_rate,sample_rate,channels,extradata_hash',
      'stream_side_data=rotation',
      'packet=stream_index,pts_time,dts_time,duration_time,size,flags,data_hash'
    ].join(':'), '-of', 'json', ...input
  ]))
  const video = streams.filter(s => s.codec_type === 'video')
  const audio = streams.filter(s => s.codec_type === 'audio')
  if (video.length !== 1 || audio.length > 1) {
    throw new ComparisonError('Expected one video and at most one audio track')
  }

  // Decode as well as comparing compressed packets. A header can change without altering a pixel.
  const hashes = runMediaTool('ffmpeg', [
    '-nostdin', '-xerror', '-abort_on', 'empty_output_stream', '-noautorotate', ...input,
    '-map', '0:v:0', '-map', '0:a:0?', '-fps_mode', 'passthrough',
    '-c:v', 'rawvideo', '-c:a', 'pcm_f32le', '-f', 'streamhash', '-hash', 'sha256', 'pipe:1'
  ])
  function track(stream: Stream) {
    const data = packets.filter(p => p.stream_index === stream.index)
    const prefix = stream.codec_type === 'video' ? '0,v,SHA256=' : '1,a,SHA256='
    const decoded = hashes.split(/\r?\n/).find(line => line.startsWith(prefix))
    if (!decoded || !data.length || !data.every(p => /^SHA256:[a-f0-9]{64}$/i.test(p.data_hash))) {
      throw new ComparisonError('Incomplete media comparison')
    }
    return { stream, packets: data, decoded }
  }
  return { video: track(video[0]), audio: audio.length ? track(audio[0]) : null }
}

type Track = ReturnType<typeof inspectExport>['video']

function describe(track: Track | null) {
  if (!track) return null
  const { extradata_hash, ...properties } = track.stream
  return { ...properties, packets: track.packets.length }
}

export function compareTrack(a: Track | null, b: Track | null) {
  if (!a || !b) return { before: describe(a), after: describe(b) }
  const times = (p: Packet) => [p.pts_time, p.dts_time, p.duration_time]
  const timed = (track: Track) => track.packets.every(p => times(p).every(t => t != null && Number.isFinite(Number(t))))
  const keys = (track: Track) => track.packets.flatMap((p, i) => p.flags.includes('K') ? [i] : [])
  return {
    before: describe(a),
    after: describe(b),
    sameCodecHeader: a.stream.extradata_hash && b.stream.extradata_hash
      ? a.stream.extradata_hash === b.stream.extradata_hash : null,
    samePacketBytes: a.packets.length === b.packets.length &&
      a.packets.every((p, i) => p.data_hash === b.packets[i].data_hash),
    sameDecodedBytes: a.decoded === b.decoded,
    sameTiming: timed(a) && timed(b) ? isDeepStrictEqual(a.packets.map(times), b.packets.map(times)) : null,
    sameKeyframePositions: a.stream.codec_type === 'video' ? isDeepStrictEqual(keys(a), keys(b)) : undefined
  }
}

export function compareExports(before: string, after: string) {
  for (const file of [before, after]) {
    const stat = statSync(file)
    if (!stat.isFile() || !stat.size || stat.size > 256 * 1024 * 1024) {
      throw new ComparisonError('Expected short MP4 files up to 256 MiB each')
    }
  }
  const structure = compareBoxes(readFileSync(before), readFileSync(after))
  const a = inspectExport(before)
  const b = inspectExport(after)
  return { structure, video: compareTrack(a.video, b.video), audio: compareTrack(a.audio, b.audio) }
}

if (import.meta.main) {
  if (process.argv.length !== 4) {
    console.error('Usage: node scripts/compare-exports.mts original.mp4 processed.mp4')
    process.exitCode = 1
  } else {
    try {
      console.log(JSON.stringify(compareExports(process.argv[2], process.argv[3]), null, 2))
    } catch (error) {
      // System and subprocess messages can include private paths.
      console.error(error instanceof ComparisonError
        ? error.message : 'Could not read or decode the files. Check the paths and the FFmpeg installation.')
      process.exitCode = 1
    }
  }
}
