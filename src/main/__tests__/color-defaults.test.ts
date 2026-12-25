import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildExportArgs, buildProxyArgs } from '@shared/ffmpeg-args'
import { getDefaultLayout } from '@shared/layout'
import type { ClipMetadata } from '@shared/types'
import { canExport, run } from '../../shared/__tests__/media-tools'
import { colorDefaults } from '../color-defaults'

const hd = { width: 1920, height: 1080, pix_fmt: 'yuv420p' }
const bt709 = { color_space: 'bt709', color_primaries: 'bt709', color_transfer: 'bt709' }
const all = { colorspace: 'bt709', color_primaries: 'bt709', color_trc: 'bt709' }

it('fills in only the colour tags a recording lacks', () => {
  expect(colorDefaults({ ...hd, ...bt709 })).toEqual({})
  expect(colorDefaults(hd)).toEqual({ colorDefaults: all })
  expect(colorDefaults({ ...hd, width: 1080, height: 1920, color_space: 'unknown' })).toEqual({ colorDefaults: all })
  expect(colorDefaults({ ...hd, width: 640, height: 480 })).toEqual({ colorDefaults: { ...all, colorspace: 'smpte170m' } })
  expect(colorDefaults({ ...hd, color_space: 'bt709' })).toEqual({ colorDefaults: { color_primaries: 'bt709', color_trc: 'bt709' } })
})

it('gives RGB no matrix and leaves wide-gamut and HDR recordings alone', () => {
  expect(colorDefaults({ ...hd, pix_fmt: 'gbrp' }).colorDefaults).not.toHaveProperty('colorspace')
  expect(colorDefaults({ ...hd, color_space: 'bt2020nc' })).toEqual({})
  expect(colorDefaults({ ...hd, color_primaries: 'bt2020' })).toEqual({})
  expect(colorDefaults({ ...hd, color_transfer: 'smpte2084' })).toEqual({})
  expect(colorDefaults({ ...hd, color_transfer: 'arib-std-b67' })).toEqual({})
})

describe.runIf(canExport())('exported colours', () => {
  let dir: string
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'clip2short-colour-')) })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  function probe(file: string) {
    return JSON.parse(run('ffprobe', ['-select_streams', 'v', '-show_streams', '-of', 'json', file]).toString()).streams[0]
  }
  function centre(file: string, { width, height }: { width: number; height: number }) {
    const frame = run('ffmpeg', ['-i', file, '-frames:v', '1', '-f', 'rawvideo', 'pipe:1'])
    const chroma = (height / 4) * (width / 2) + width / 4
    return [frame[(height / 2) * width + width / 2], frame[width * height + chroma], frame[width * height * 1.25 + chroma]]
  }

  // The same orange-red, stored the way each kind of recording stores it.
  it.each([
    ['untagged HD', 1280, 720, [92, 105, 190], null],
    ['untagged SD', 640, 480, [102, 98, 191], null],
    ['BT.709', 1280, 720, [92, 105, 190], ['bt709', 'tv']],
    ['BT.601', 1280, 720, [102, 98, 191], ['smpte170m', 'tv']],
    ['full range', 1280, 720, [88, 102, 199], ['bt709', 'pc']]
  ] as const)('keeps the colour of a %s recording with and without captions', (name, width, height, stored, tags) => {
    const source = join(dir, `${name}.mp4`)
    const pixels = width * height
    const frame = Buffer.concat([Buffer.alloc(pixels, stored[0]), Buffer.alloc(pixels / 4, stored[1]), Buffer.alloc(pixels / 4, stored[2])])
    run('ffmpeg', [
      '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', `${width}x${height}`, '-r', '30', '-i', 'pipe:0',
      ...(tags ? ['-vf', `setparams=color_primaries=${tags[0]}:color_trc=${tags[0]}:colorspace=${tags[0]}:range=${tags[1]}`,
        '-colorspace', tags[0], '-color_range', tags[1]] : []),
      '-c:v', 'libopenh264', '-b:v', '4M', source
    ], Buffer.concat(Array(5).fill(frame)))

    const video = probe(source)
    expect(video.color_space ?? 'unknown').toBe(tags?.[0] ?? 'unknown')
    const clip: ClipMetadata = {
      filePath: source, fileName: 'source.mp4', width, height, fps: 30, durationSec: 5 / 30,
      videoCodec: 'h264', isHdr: false, ...colorDefaults(video), audioTracks: []
    }
    const expectColour = (actual: number[], wanted: readonly number[]) =>
      actual.forEach((value, i) => expect(Math.abs(value - wanted[i]), `${actual}`).toBeLessThanOrEqual(3))

    for (const captions of [false, true]) {
      const output = join(dir, `${name}-${captions}.mp4`)
      run('ffmpeg', buildExportArgs({
        clip, layout: getDefaultLayout('blur', width, height), trim: { startSec: 0, endSec: 0.1 }, audioMix: [],
        settings: { fps: 30, bitrateMbps: 8 }, encoder: 'libopenh264', outputPath: output,
        ...(captions ? { captionOverlay: { bandY: 1600, bandHeight: 64 } } : {})
      }), captions ? Buffer.alloc(1080 * 64 * 4 * 3) : undefined)
      const gamut = tags?.[0] ?? 'bt709'
      expect(probe(output)).toMatchObject({
        color_range: 'tv', color_space: 'bt709', color_primaries: gamut, color_transfer: gamut
      })
      expectColour(centre(output, { width: 1080, height: 1920 }), [92, 105, 190])
    }

    const proxy = join(dir, `${name}-proxy.mp4`)
    run('ffmpeg', buildProxyArgs({
      inputPath: source, outputPath: proxy, encoder: 'libopenh264', hasAudio: false, colorDefaults: clip.colorDefaults
    }))
    const made = probe(proxy)
    // Previews keep a full-range picture as it is, and say so.
    expect(made).toMatchObject({ color_range: tags?.[1] ?? 'tv', color_space: 'bt709' })
    expectColour(centre(proxy, made), tags?.[1] === 'pc' ? stored : [92, 105, 190])
  }, 60_000)
})
