import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildExportArgs } from '../ffmpeg-args'
import { getDefaultLayout } from '../layout'
import type { ClipMetadata } from '../types'

function run(name: 'ffmpeg' | 'ffprobe', args: string[], input?: Buffer): Buffer {
  const binary = process.platform === 'win32' ? resolve('vendor/ffmpeg/bin', name + '.exe') : name
  return execFileSync(binary, ['-v', 'error', ...args], {
    input, maxBuffer: 16 * 1024 * 1024, timeout: 60_000, stdio: 'pipe'
  })
}

// The Windows checks always fetch the pinned FFmpeg. Elsewhere the test needs one on the PATH.
function canExport(): boolean {
  if (process.platform === 'win32') return existsSync(resolve('vendor/ffmpeg/bin/ffmpeg.exe'))
  try {
    return run('ffmpeg', ['-hide_banner', '-encoders']).includes('libopenh264')
  } catch {
    return false
  }
}

// Made-up values. Every text marker starts with C2SLEAK.
const LOCATION = '+12.3456-065.4321/'
// MP4 stores the place as binary numbers, longitude first, so a text search alone would miss it.
const LOCATION_BYTES = Buffer.alloc(8)
LOCATION_BYTES.writeInt32BE(Math.trunc(-65.4321 * 65536), 0)
LOCATION_BYTES.writeInt32BE(Math.trunc(12.3456 * 65536), 4)
const FORMAT_TAGS = {
  location: LOCATION, title: 'C2SLEAK-title', artist: 'C2SLEAK-artist',
  comment: 'C2SLEAK-comment', c2s_custom: 'C2SLEAK-custom'
}
const VIDEO_NAME = 'C2SLEAK-video'
const AUDIO_NAME = 'C2SLEAK-audio'
const CHAPTER = 'C2SLEAK-chapter'
const MARKERS = [...Object.values(FORMAT_TAGS), VIDEO_NAME, AUDIO_NAME, CHAPTER]

function probe(file: string) {
  const text = run('ffprobe', ['-show_format', '-show_streams', '-show_chapters', '-of', 'json', file]).toString()
  return { text, ...JSON.parse(text) }
}

describe.runIf(canExport())('exported file metadata', () => {
  let dir: string
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'clip2short-metadata-')) })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it.each(['mp4', 'mkv'])('drops private details from a rotated %s and keeps picture, sound and captions', (type) => {
    const upright = join(dir, `upright-${type}.mp4`)
    const source = join(dir, `source.${type}`)
    const output = join(dir, `short-${type}.mp4`)

    // Red on the left, blue on the right. The quarter turn stacks them.
    run('ffmpeg', [
      '-f', 'lavfi', '-i', 'color=red:size=320x180:rate=30:duration=2,drawbox=x=160:w=160:h=180:color=blue:t=fill',
      '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=2',
      '-c:v', 'libopenh264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', upright
    ])
    const chapters = [
      ';FFMETADATA1', ...Object.entries(FORMAT_TAGS).map(([key, value]) => `${key}=${value}`),
      '[CHAPTER]', 'TIMEBASE=1/1000', 'START=0', 'END=2000', `title=${CHAPTER}`, ''
    ].join('\n')
    run('ffmpeg', [
      '-display_rotation:v:0', '90', '-i', upright, '-f', 'ffmetadata', '-i', 'pipe:0',
      '-map', '0', '-c', 'copy', '-map_metadata', '1', '-map_chapters', '1',
      ...['title', 'handler_name'].flatMap((key) => [
        '-metadata:s:v:0', `${key}=${VIDEO_NAME}`, '-metadata:s:a:0', `${key}=${AUDIO_NAME}`
      ]),
      ...(type === 'mp4' ? ['-movflags', 'use_metadata_tags'] : []), source
    ], Buffer.from(chapters))

    // Without this the test could pass because the source never held the details.
    const before = probe(source)
    for (const marker of MARKERS) expect(before.text).toContain(marker)
    expect(before.text).toContain('"rotation"')

    const clip: ClipMetadata = {
      filePath: source, fileName: `source.${type}`, width: 180, height: 320, fps: 30, durationSec: 2,
      videoCodec: 'h264', isHdr: false,
      audioTracks: [{ streamIndex: 1, audioIndex: 0, codec: 'aac', channels: 1, sampleRate: 48000, title: AUDIO_NAME }]
    }
    // One solid green caption frame stays up for the whole export.
    const bandHeight = 64
    const caption = Buffer.alloc(1080 * bandHeight * 4, Buffer.from([0, 255, 0, 255]))
    run('ffmpeg', buildExportArgs({
      clip, layout: getDefaultLayout('blur', clip.width, clip.height), trim: { startSec: 0, endSec: 1 },
      audioMix: [{ audioIndex: 0, enabled: true, gain: 1 }], settings: { fps: 30, bitrateMbps: 4 },
      encoder: 'libopenh264', outputPath: output, captionOverlay: { bandY: 1600, bandHeight }
    }), Buffer.concat(Array(30).fill(caption)))

    const after = probe(output)
    const bytes = readFileSync(output)
    for (const marker of [...MARKERS, 'C2SLEAK', 'c2s_custom', '12.3456', '65.4321']) {
      expect(after.text).not.toContain(marker)
      expect(bytes.includes(marker)).toBe(false)
    }
    expect(bytes.includes(LOCATION_BYTES)).toBe(false)
    expect(bytes.includes('loci')).toBe(false)
    expect(after.chapters).toEqual([])
    // Only the MP4 writer's own tags remain.
    expect(Object.keys(after.format.tags).sort()).toEqual(['compatible_brands', 'encoder', 'major_brand', 'minor_version'])

    expect(after.streams).toHaveLength(2)
    expect(after.streams[0]).toMatchObject({
      codec_name: 'h264', width: 1080, height: 1920,
      color_primaries: 'bt709', color_transfer: 'bt709', color_space: 'bt709'
    })
    // MKV rounds timestamps to milliseconds, so some FFmpeg versions add one frame.
    expect(Math.abs(Number(after.streams[0].nb_frames) - 30)).toBeLessThanOrEqual(1)
    expect(after.streams[1]).toMatchObject({ codec_name: 'aac', sample_rate: '48000', channels: 2 })
    // The pixels are already turned, so a leftover rotation would turn them twice.
    expect(after.text).not.toContain('"rotation"')

    const pixels = run('ffmpeg', ['-ss', '0.5', '-i', output, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'])
    const strongest = (y: number) => {
      const at = (y * 1080 + 540) * 3
      const rgb = [...pixels.subarray(at, at + 3)]
      return ['red', 'green', 'blue'][rgb.indexOf(Math.max(...rgb))]
    }
    // FFmpeg's positive angles turn counterclockwise, which puts the right side on top.
    expect([strongest(480), strongest(1440), strongest(1632)]).toEqual(['blue', 'red', 'green'])

    const sound = run('ffmpeg', ['-i', output, '-map', '0:a:0', '-f', 's16le', 'pipe:1'])
    expect(sound.some((byte) => byte !== 0)).toBe(true)
  }, 120_000)
})
