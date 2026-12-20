import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { buildExportArgs, buildVideoFilter, classifyFfmpegBuildConf } from '../ffmpeg-args'
import { getDefaultLayout } from '../layout'

const binary = (name: string) => process.platform === 'win32' ? resolve('vendor/ffmpeg/bin', name + '.exe') : name
const run = (name: string, args: string[]) => execFileSync(binary(name), ['-v', 'error', ...args], {
  encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 180_000
})

interface Packet {
  codec_type: string
  pts_time: string
  duration_time: string
  data_hash: string
  size: string
}

function inspect(file: string) {
  const result = JSON.parse(run('ffprobe', [
    '-show_streams', '-show_packets', '-show_data_hash', 'sha256',
    '-show_entries', 'stream=codec_type,width,height,avg_frame_rate,time_base,sample_rate,extradata_hash:packet=codec_type,pts_time,duration_time,data_hash,size',
    '-of', 'json', file
  ]))
  const video = (result.packets as Packet[]).filter(p => p.codec_type === 'video')
  const audio = (result.packets as Packet[]).filter(p => p.codec_type === 'audio')
  expect(result.streams).toMatchObject([
    { width: 1080, height: 1920, avg_frame_rate: '60/1' }, { sample_rate: '48000' }
  ])
  expect(video).toHaveLength(480)
  expect(audio.length).toBeGreaterThan(370)
  for (const packet of [...video, ...audio]) expect(packet.data_hash).toMatch(/^SHA256:/)
  const motionBytes = video.filter(p => Number(p.pts_time) >= 2 && Number(p.pts_time) < 6)
    .reduce((sum, p) => sum + Number(p.size), 0)
  return {
    video, audio, streams: result.streams,
    summary: { bytes: statSync(file).size, motionMbps: motionBytes * 8 / 4e6, videoClock: result.streams[0].time_base }
  }
}

it.runIf(process.env.C2S_UPLOAD_COMPARISON === '1')('creates and verifies local upload comparisons', () => {
  expect(classifyFfmpegBuildConf(run('ffmpeg', ['-version']))).toBe('verified')
  const root = resolve('tmp-ui-check')
  mkdirSync(root, { recursive: true })
  const directory = mkdtempSync(join(root, 'upload-'))
  console.log(directory)
  const source = join(directory, 'pattern.mkv')
  const standard = join(directory, 'standard.mp4')
  const repacked = join(directory, 'repacked.mp4')
  const higher = join(directory, 'higher.mp4')

  // Pan the grid for the middle four seconds. Pair each white flash with a tone.
  run('ffmpeg', [
    '-f', 'lavfi', '-i', [
      'testsrc2=size=1920x1080:rate=60:duration=8',
      'drawgrid=w=37:h=29:t=1:c=white@0.45',
      "scroll=horizontal=0.023:enable='between(t,2,6)'",
      'drawtext=fontfile=node_modules/@fontsource/rubik/files/rubik-latin-700-normal.woff:text=SCORE 1250:fontsize=16:fontcolor=white:borderw=1:x=755:y=216',
      "drawbox=x=910:y=460:w=100:h=100:c=white:t=fill:enable='lt(mod(t,1),0.1)'"
    ].join(','),
    '-f', 'lavfi', '-i', 'aevalsrc=0.15*sin(2*PI*880*t)*lt(mod(t\\,1)\\,0.1):s=48000:d=8',
    '-c:v', 'ffv1', '-c:a', 'pcm_s16le', source
  ])

  const clip = {
    filePath: source, fileName: 'pattern.mkv', width: 1920, height: 1080, fps: 60,
    durationSec: 8, videoCodec: 'ffv1', isHdr: false,
    audioTracks: [{ streamIndex: 1, audioIndex: 0, codec: 'pcm_s16le', channels: 1, sampleRate: 48000, title: 'Tone' }]
  }
  const layout = getDefaultLayout('full')
  function motionError(file: string) {
    // Compare the moving section against the identical crop before compression.
    const filter = buildVideoFilter(clip, layout, 60, 'reference')
    const stats = run('ffmpeg', [
      '-i', source, '-i', file, '-filter_complex', filter + ';[1:v][reference]psnr=stats_file=-',
      '-an', '-f', 'null', '-'
    ])
    const errors = Array.from(stats.matchAll(/mse_avg:([\d.]+)/g), match => Number(match[1]))
    expect(errors).toHaveLength(480)
    return errors.slice(120, 360).reduce((sum, error) => sum + error, 0) / 240
  }

  function encode(outputPath: string, bitrateMbps: number) {
    run('ffmpeg', buildExportArgs({
      clip, layout, trim: { startSec: 0, endSec: 8 },
      audioMix: [{ audioIndex: 0, enabled: true, gain: 1 }],
      settings: { fps: 60, bitrateMbps }, encoder: 'libopenh264', outputPath
    }))
  }
  encode(standard, 12)
  const baseline = inspect(standard)
  run('ffmpeg', ['-i', standard, '-map', '0', '-c', 'copy', '-video_track_timescale', '90000', '-movflags', '+faststart', repacked])
  const copy = inspect(repacked)
  expect(copy.summary.videoClock).toBe('1/90000')
  expect(copy.summary.videoClock).not.toBe(baseline.summary.videoClock)
  expect(copy.streams).toEqual([{ ...baseline.streams[0], time_base: '1/90000' }, baseline.streams[1]])
  expect(copy.video).toEqual(baseline.video)
  expect(copy.audio).toEqual(baseline.audio)
  encode(higher, 20)
  const high = inspect(higher)
  expect(high.audio).toEqual(baseline.audio)
  expect(high.video.map(p => p.pts_time)).toEqual(baseline.video.map(p => p.pts_time))
  expect(high.summary.motionMbps).toBeGreaterThan(baseline.summary.motionMbps)
  const motionMse = motionError(standard)
  const report = {
    standard: { ...baseline.summary, motionMse },
    repacked: { ...copy.summary, motionMse },
    higher: { ...high.summary, motionMse: motionError(higher) }
  }
  writeFileSync(join(directory, 'results.json'), JSON.stringify(report, null, 2))
  console.log(report)
  unlinkSync(source)
}, 600_000)
