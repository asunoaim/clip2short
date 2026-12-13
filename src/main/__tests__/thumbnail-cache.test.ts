import { mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ThumbnailCache, parsePictureDuration, thumbnailKey } from '../thumbnail-cache'

const key = '0123456789abcd'
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])

describe('library thumbnail data', () => {
  it('reads the duration line and ignores unrelated metadata', () => {
    expect(parsePictureDuration('  title: Duration: 12:34:56.00\r\n  Duration: 01:02:03.45, start: 0')).toBe(3723.45)
    expect(parsePictureDuration('  Duration: N/A, start: 0')).toBe(0)
    expect(parsePictureDuration('  Duration: 00:00:00.58, start: 0')).toBe(0.58)
  })

  it('accepts only a single clip key and JPEG extension', () => {
    expect(thumbnailKey(new URL(`media://thumb/${key}.jpg`))).toBe(key)
    for (const path of ['test.jpg', key + '.json', 'sub/' + key + '.jpg', key + '%2F.jpg', key + '.jpg?x']) {
      expect(thumbnailKey(new URL('media://thumb/' + path))).toBeNull()
    }
    expect(thumbnailKey(new URL(`media://proxy/${key}.jpg`))).toBeNull()
  })
})

describe('thumbnail cache', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'c2s-thumb-')) })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('saves concurrent thumbnails and reopens them without decoding text', async () => {
    const cache = new ThumbnailCache(dir)
    const keys = [key, 'ffffffffffffff', 'eeeeeeeeeeeeee', 'dddddddddddddd']
    await Promise.all(keys.map((id, i) => cache.store(id, i + 1, jpeg)))
    const reopened = new ThumbnailCache(dir)
    for (const [i, id] of keys.entries()) {
      expect(await reopened.lookup(id)).toEqual({ durationSec: i + 1, image: `media://thumb/${id}.jpg` })
      expect(await reopened.read(id)).toEqual(Buffer.from(jpeg))
    }
    expect(await reopened.read('../library')).toBeNull()
    rmSync(join(dir, key + '.jpg'))
    expect(await reopened.lookup(key)).toBeNull()
  })

  it('converts an existing text thumbnail on demand', async () => {
    writeFileSync(join(dir, key + '.json'), JSON.stringify({
      image: 'data:image/jpeg;base64,' + Buffer.from(jpeg).toString('base64'), durationSec: 8
    }))
    const cache = new ThumbnailCache(dir)
    expect(await cache.lookup(key)).toMatchObject({ durationSec: 8 })
    expect(await cache.read(key)).toEqual(Buffer.from(jpeg))
    expect(readdirSync(dir).sort()).toEqual([key + '.jpg', 'durations.json'])
  })

  it('drops the oldest JPEGs and their matching duration entries together', async () => {
    const durations: Record<string, number> = {}
    for (let i = 0; i < 550; i++) {
      const id = i.toString(16).padStart(14, '0')
      const path = join(dir, id + '.jpg')
      writeFileSync(path, jpeg)
      utimesSync(path, i + 100, i + 100)
      durations[id] = 4
    }
    const index = join(dir, 'durations.json')
    writeFileSync(index, JSON.stringify(durations))
    await new ThumbnailCache(dir).store(key, 9, jpeg)
    const kept = JSON.parse(readFileSync(index, 'utf8'))
    expect(Object.keys(kept)).toHaveLength(500)
    expect(kept[key]).toBe(9)
    expect(kept['00000000000000']).toBeUndefined()
    expect(readdirSync(dir).filter((file) => file.endsWith('.jpg')).sort())
      .toEqual(Object.keys(kept).map((id) => id + '.jpg').sort())
  })
})
