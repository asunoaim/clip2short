import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getDefaultCaptionStyle } from '@shared/captions'
import { planOutput, publishShort, shortSuffix } from '../short-output'
import { listShorts, openEarlierShort, selectShort, sanitizeSession } from '@shared/session'
import { getDefaultLayout } from '@shared/layout'
import { Library, clipKey } from '../library'

let root: string
let rec: string
let clip: string
let library: Library
const make = (): Library =>
  new Library({
    userDataPath: root,
    onError: () => {},
    makeThumb: async () => ({ durationSec: 5, jpeg: new Uint8Array([1]) })
  })

function session(words = 1): object {
  return {
    version: 1,
    metadata: {
      filePath: clip, fileName: 'clip.mkv', width: 1920, height: 1080, fps: 60, durationSec: 5, audioTracks: []
    },
    layout: getDefaultLayout('split', 1920, 1080),
    trim: { startSec: 0, endSec: 5 },
    captions: {
      clipId: 'x', language: 'en', modelId: 'small-q5_1', audioIndex: 0,
      transcribedRange: { startSec: 0, endSec: 5 },
      words: Array.from({ length: words }, (_, i) => ({
        id: `w${i}`, text: 'hi', startSec: 1, endSec: 2, confidence: 1
      }))
    },
    captionStyle: getDefaultCaptionStyle('split'),
    audioMix: [], captionSourceIndex: 0, captionLanguage: 'auto', fps: 60, bitrateMbps: 16
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'c2s-library-test-'))
  rec = join(root, 'rec')
  mkdirSync(rec)
  clip = join(rec, 'clip.mkv')
  writeFileSync(clip, 'video')
  library = make()
  library.setFolder(rec)
})

afterEach(() => {
  library.stopWatching()
  rmSync(root, { recursive: true, force: true })
})

describe('library listing', () => {
  it('pages past a thousand clips without losing tied timestamps', async () => {
    const when = new Date(2025, 0, 1)
    for (let i = 0; i < 1000; i++) {
      const file = join(rec, 'take-' + i + '.mp4')
      writeFileSync(file, 'sample')
      utimesSync(file, when, when)
    }
    const first = await library.list([], false)
    const second = await library.list([], false, true, 1)
    expect(first.clips).toHaveLength(1000)
    expect(first.moreClips).toBe(1)
    expect(second.offset).toBe(1000)
    expect(second.moreClips).toBe(0)
    expect(new Set([...first.clips, ...second.clips].map(row => row.key)).size).toBe(1001)
    expect((await library.list([], false, true, 0)).clips[0].key).toBe(first.clips[0].key)
  })

  it('lists clips and subfolders, and hides exports until asked', async () => {
    mkdirSync(join(rec, 'Sample'))
    writeFileSync(join(rec, 'Sample', 'b.mp4'), 'b')
    writeFileSync(join(rec, 'clip_short.mp4'), 'x')
    writeFileSync(join(rec, 'mine.mp4'), 'x')
    library.recordOwnOutput(join(rec, 'mine.mp4'))
    const top = await library.list([], false)
    expect(top.folders).toEqual(['Sample'])
    expect(top.clips.map((c) => c.name)).toEqual(['clip.mkv'])
    expect(top.hiddenExports).toBe(2)
    expect((await library.list([], true)).clips).toHaveLength(3)
    expect((await library.list(['Sample'], false)).clips.map((c) => c.name)).toEqual(['b.mp4'])
  })

  it('refuses paths and links that leave the folder', async () => {
    const outside = join(root, 'outside')
    mkdirSync(outside)
    writeFileSync(join(outside, 'secret.mp4'), 'x')
    symlinkSync(outside, join(rec, 'link'), 'junction')
    expect((await library.list(['..', 'outside'], false)).error).toBe('missing')
    expect((await library.list(['link'], false)).error).toBe('missing')
    expect((await library.list([], false)).folders).toEqual([])
    expect((await library.list(['nope'], false)).error).toBe('missing')
  })

  it.runIf(process.platform === 'win32')('calls only a locked, just changed file a recording', async () => {
    expect(await library.check(clip)).toBe('ok')
    const handle = await open(clip, 'r+')
    expect(await library.check(clip)).toBe('recording')
    await handle.close()
    expect(await library.check(join(rec, 'gone.mp4'))).toBe('missing')
  })
})

describe('local drafts', () => {
  it('restores a direct import after export, restart and a move without a library folder', async () => {
    rmSync(join(root, 'library.json'))
    const app = make()
    const { key } = (await app.openClip(clip, 5))!
    expect(await app.recentDrafts()).toEqual([])
    const trim = { startSec: 0.5, endSec: 4.5, pauses: {
      audioIndex: 0, paddingSec: 0, cuts: [{ startSec: 2, endSec: 3 }]
    } }
    const audioMix = [{ audioIndex: 0, enabled: true, gain: 0.6 }]
    const original = sanitizeSession(session(), clip)!
    const captions = { ...original.captions!, edited: true,
      words: [{ ...original.captions!.words[0], text: 'Corrected' }] }
    const draft = { ...original, captions, trim, audioMix }
    expect(await app.saveSession(key, draft, true)).toBe(1)
    await app.markExported(key, 1)
    const restarted = make()
    expect(await restarted.draftSource(key)).toBe(clip)
    expect((await restarted.openClip(clip, 5))?.edited).toBe(true)
    expect(await restarted.recentDrafts()).toMatchObject([{ key, path: clip }])
    const moved = join(root, 'moved.mkv')
    renameSync(clip, moved)
    expect(await restarted.draftSource(key)).toBeNull()
    const reopened = (await restarted.openClip(moved, 5))!
    expect(sanitizeSession(reopened.session, moved)).toMatchObject({
      trim, audioMix, captions, layout: original.layout
    })
    expect(await make().recentDrafts()).toMatchObject([{ key: reopened.key, path: moved }])
  })

  it('locates the chosen draft after the whole folder moves and keeps a wrong pick separate', async () => {
    const { key } = (await library.openClip(clip, 5))!
    const shorts = { id: 'one', name: 'Intro', before: [], after: [{ id: 'two', name: 'Finish', edit: session() }] }
    await library.saveSession(key, { ...session(), shorts }, true)
    expect(await make().recentDrafts()).toMatchObject([{ key, shortCount: 2 }])
    const folder = join(root, 'moved')
    renameSync(rec, folder)
    const moved = join(folder, 'clip.mkv')
    const wrong = join(folder, 'clip-2.mkv')
    writeFileSync(wrong, 'other footage')
    expect(await library.openClip(wrong, 5, key)).toBeNull()
    expect(await library.openClip(moved, 6, key)).toBeNull()
    expect(await make().recentDrafts()).toMatchObject([{ key, shortCount: 2 }])
    const reopened = await library.openClip(moved, 5, key)
    expect(reopened?.session).toMatchObject({ shorts })
    expect(await make().recentDrafts()).toMatchObject([{ key: reopened?.key, shortCount: 2, path: moved }])
    expect(readFileSync(moved, 'utf8')).toBe('video')
    expect(readFileSync(wrong, 'utf8')).toBe('other footage')
  })

  it('shows a picture for a draft outside the listed folder, and keeps it after the file is gone', async () => {
    writeFileSync(clip, Buffer.alloc(65536, 1))
    utimesSync(clip, 1000, 1000)
    const { key } = (await library.openClip(clip, 5))!
    const fresh = make()
    expect(await fresh.thumb(key, 'j')).toBe('later')
    await library.saveSession(key, session(), true)
    const app = make()
    expect(await app.thumb(key, 'j')).toMatchObject({ durationSec: 5 })
    rmSync(clip)
    expect(await app.thumb(key, 'j')).toMatchObject({ durationSec: 5 })
  })

  it('keeps a replacement separate and removes only the chosen draft', async () => {
    const { key } = (await library.openClip(clip, 5))!
    await library.saveSession(key, session(), true)
    writeFileSync(clip, 'replacement')
    expect(await library.draftSource(key)).toBeNull()
    const next = (await library.openClip(clip, 5))!
    expect(next.session).toBeNull()
    await library.saveSession(next.key, session(2), true)
    expect(await library.removeDraft('../library')).toBe(false)
    expect(await library.removeDraft(key)).toBe(true)
    expect(await make().recentDrafts()).toMatchObject([{ key: next.key }])
    expect(await library.removeDraft(next.key)).toBe(true)
    expect(await make().recentDrafts()).toEqual([])
    expect((await make().openClip(clip, 5))!.session).toBeNull()
    expect(readFileSync(clip, 'utf8')).toBe('replacement')
  })

  it('reports a failed save when the draft index cannot be written', async () => {
    const { key } = (await library.openClip(clip, 5))!
    mkdirSync(join(root, 'library.json.tmp'))
    expect(await library.saveSession(key, session(), true)).toBe(false)
  })
})

describe('library edits', () => {
  it('reopens edits after another folder was chosen, and keeps saving the open clip', async () => {
    const opened = (await library.openClip(clip, 5))!
    expect(opened.session).toBeNull()
    expect(await library.saveSession(opened.key, session(), true)).toBe(1)
    const other = join(root, 'other')
    mkdirSync(other)
    library.setFolder(other)
    expect(await library.saveSession(opened.key, session(2), true)).toBe(2)
    const again = (await make().openClip(clip, 5))!
    expect(again.key).toBe(opened.key)
    expect((again.session as { captions: { words: unknown[] } }).captions.words).toHaveLength(2)
    const loose = join(root, 'loose.mp4')
    writeFileSync(loose, 'x')
    expect(await library.openClip(loose, 5)).toMatchObject({ session: null })
  })

  it('marks a clip edited only for real edits, and keeps the mark', async () => {
    const { key } = (await library.openClip(clip, 5))!
    await library.saveSession(key, session(), false)
    expect((await library.list([], false)).clips[0].mark).toBeUndefined()
    await library.saveSession(key, session(), true)
    await library.saveSession(key, session(), false)
    expect((await library.list([], false)).clips[0].mark).toBe('edited')
    const rev = await library.saveSession(key, session(), false)
    library.markExported(key, rev as number)
    expect((await library.list([], false)).clips[0].mark).toBe('exported')
  })

  it('treats sessions saved by the inbox as edited', async () => {
    const st = statSync(clip)
    const key = clipKey(clip, st.size, st.mtimeMs)
    mkdirSync(join(root, 'sessions'))
    const file = join(root, 'sessions', `${key}.json`)
    writeFileSync(file, JSON.stringify(session()))
    expect((await library.openClip(clip, 5))!.session).not.toBeNull()
    await library.saveSession(key, session(), false)
    expect(JSON.parse(readFileSync(file, 'utf8')).edited).toBe(true)
  })

  it('uses the same key in the list and on opening through a junction root', async () => {
    const link = join(root, 'linked')
    symlinkSync(rec, link, 'junction')
    library.setFolder(link)
    const viaLink = join(link, 'clip.mkv')
    const { key } = (await library.openClip(viaLink, 5))!
    const st = statSync(viaLink)
    expect(key).toBe(clipKey(viaLink, st.size, st.mtimeMs))
    expect((await library.list([], false)).clips[0].key).toBe(key)
  })

  it('carries edits over to a renamed file, but not while the old folder is gone', async () => {
    const { key } = (await library.openClip(clip, 5))!
    await library.saveSession(key, session(), true)
    const renamed = join(rec, 'renamed.mkv')
    renameSync(clip, renamed)
    const words = (s: unknown): number => (s as { captions: { words: unknown[] } }).captions.words.length
    const first = (await library.openClip(renamed, 5))!
    expect(words(first.session)).toBe(1)
    expect(existsSync(join(root, 'sessions', `${key}.json`))).toBe(false)
    await library.saveSession(first.key, session(2), true)
    // Back to the old name, then to a third one: always the newest edits
    renameSync(renamed, clip)
    const back = (await library.openClip(clip, 5))!
    expect(words(back.session)).toBe(2)
    await library.saveSession(back.key, session(3), true)
    const third = join(rec, 'third.mkv')
    renameSync(clip, third)
    expect(words((await library.openClip(third, 5))!.session)).toBe(3)
  })

  it('does not take edits away from a clip on an unplugged drive', async () => {
    const { key } = (await library.openClip(clip, 5))!
    await library.saveSession(key, session(), true)
    const moved = join(root, 'copy.mkv')
    renameSync(clip, moved)
    renameSync(rec, join(root, 'unplugged'))
    expect(await library.openClip(moved, 5)).toMatchObject({ session: null })
  })

  it('sets aside damaged sessions and library files instead of overwriting them', async () => {
    const { key } = (await library.openClip(clip, 5))!
    const file = join(root, 'sessions', `${key}.json`)
    await library.saveSession(key, session(), true)
    writeFileSync(file, '{broken')
    expect((await library.openClip(clip, 5))!.session).toBeNull()
    expect(readdirSync(join(root, 'sessions')).filter((n) => n.endsWith('.bak'))).toHaveLength(1)
    writeFileSync(join(root, 'library.json'), '{broken')
    expect(make().getFolder()).toBeNull()
    expect(readdirSync(root).some((n) => /^library\.json\.\d+\.bak$/.test(n))).toBe(true)
  })

  it('waits for pending saves before reading a session', async () => {
    const { key } = (await library.openClip(clip, 5))!
    void library.saveSession(key, session(1), true)
    void library.saveSession(key, session(4), true)
    const again = (await library.openClip(clip, 5))!
    expect((again.session as { captions: { words: unknown[] } }).captions.words).toHaveLength(4)
  })

  it.runIf(process.platform === 'win32')('never writes over a library file it could not read', async () => {
    const before = readFileSync(join(root, 'library.json'), 'utf8')
    const lock = await open(join(root, 'library.json'), 0x10000000)
    const other = make()
    await lock.close()
    expect(other.getFolder()).toBe(rec)
    expect(readFileSync(join(root, 'library.json'), 'utf8')).toBe(before)
  })

  it('keeps pictures working for the newest list when an older read ends late', async () => {
    mkdirSync(join(rec, 'sub'))
    const b = join(rec, 'sub', 'b.mp4')
    // Big enough to take disk blocks (Windows stores tiny files without any)
    writeFileSync(b, Buffer.alloc(65536, 1))
    utimesSync(b, 1000, 1000)
    for (let i = 0; i < 300; i++) writeFileSync(join(rec, `f${i}.mp4`), 'x')
    const slow = library.list([], false)
    const fast = await library.list(['sub'], false)
    await slow
    expect(await library.thumb(fast.clips[0].key, 'j')).toMatchObject({ durationSec: 5 })
  })

  it('refuses to save when the file changed, and never follows odd keys', async () => {
    const { key } = (await library.openClip(clip, 5))!
    writeFileSync(clip, 'a different recording')
    expect(await library.saveSession(key, session(), true)).toBe(false)
    expect(await library.saveSession('..\\presets', session(), true)).toBe(false)
    expect(await library.thumb('..\\presets', 'job')).toBe('later')
  })

  it('persists rapid async library writes durably once flushed', async () => {
    const { key } = (await library.openClip(clip, 5))!
    void library.saveSession(key, session(1), true)
    const finalRev = await library.saveSession(key, session(3), true)
    void library.markExported(key, finalRev as number)
    void library.recordOwnOutput(join(rec, 'clip_short.mp4'))
    await library.flush()

    const reloaded = make()
    const listed = await reloaded.list([], false)
    expect(listed.clips[0].mark).toBe('exported')
    expect(listed.hiddenExports).toBe(0)
    const reopened = (await reloaded.openClip(clip, 5))!
    expect((reopened.session as { captions: { words: unknown[] } }).captions.words).toHaveLength(3)
  })
})

describe('focus refresh', () => {
  it('reuses unchanged listings only on focus and detects additions', async () => {
    const first = await library.list([], false)
    expect(await library.list([], false, true)).toBe(first)
    expect(await library.list([], false)).not.toBe(first)
    writeFileSync(join(rec, 'new.mp4'), 'new')
    expect((await library.list([], false, true)).clips).toHaveLength(2)
  })

  it('invalidates the listing after overwriting an existing recording', async () => {
    const first = await library.list([], false)
    writeFileSync(clip, 'different video')
    await expect.poll(async () => (await library.list([], false, true)).clips[0].key)
      .not.toBe(first.clips[0].key)
    expect(await library.thumb(first.clips[0].key, 'job')).toBe('later')
  })

  it('does not reuse stale export marks or another folder on focus', async () => {
    mkdirSync(join(rec, 'sub'))
    await library.list([], false)
    await library.recordOwnOutput(clip)
    expect((await library.list([], false, true)).hiddenExports).toBe(1)
    expect((await library.list([], true, true)).clips).toHaveLength(1)
    expect((await library.list(['sub'], true, true)).clips).toHaveLength(0)
  })
})

it('keeps overlapping Shorts through rapid saves and reopens the last active edit', async () => {
  const { key } = (await library.openClip(clip, 5))!
  const original = sanitizeSession(session(), clip)!
  expect(original.shorts).toBeUndefined()
  const { version, metadata, ...edit } = original
  const replay = structuredClone(edit)
  replay.layout = getDefaultLayout('full', 1920, 1080)
  replay.trim.startSec = 1
  replay.captions!.words[0].text = 'Replay'
  replay.captions!.edited = true
  replay.audioMix = [{ audioIndex: 0, enabled: true, gain: 0.7 }]
  edit.trim.pauses = { audioIndex: 0, paddingSec: 0, cuts: [{ startSec: 3, endSec: 4 }] }
  const rows = [{ id: 'a', name: 'Goal', edit }, { id: 'b', name: 'Replay', edit: replay }]
  await Promise.all(rows.map(({ edit }, i) => library.saveSession(key, {
    version, metadata, ...edit, shorts: selectShort(rows, i)
  }, true)))
  const reopened = sanitizeSession((await make().openClip(clip, 5))!.session, clip)!
  expect(reopened.shorts?.id).toBe('b')
  expect(listShorts(reopened.shorts!, reopened)).toMatchObject(rows)
})

it('protects the original once and keeps all earlier edits across saves, restarts and moves', async () => {
  const { key } = (await library.openClip(clip, 5))!
  const { version, metadata, ...edit } = sanitizeSession(session(), clip)!
  const intro = {
    ...edit,
    trim: { ...edit.trim, pauses: { audioIndex: 0, paddingSec: 0, cuts: [{ startSec: 2, endSec: 3 }] } },
    captions: { ...edit.captions!, edited: true }, bitrateMbps: 24
  }
  const finish = { ...edit, fps: 30, audioMix: [{ audioIndex: 0, enabled: true, gain: 0.6 }], extra: 'keep' }
  const shorts = {
    id: 'b', name: 'Middle', before: [{ id: 'a', name: 'Intro', edit: intro }],
    after: [{ id: 'c', name: 'Finish', edit: finish }]
  }
  await library.saveSession(key, { version, metadata, ...edit, shorts }, true)
  const folder = join(root, 'sessions')
  const original = readFileSync(join(folder, `${key}.json`))
  const restarted = make()
  expect(await restarted.recentDrafts()).toMatchObject([{
    activeName: 'Middle',
    earlierShorts: [{ id: 'a', name: 'Intro', lengthSec: 4 }, { id: 'c', name: 'Finish', lengthSec: 5 }]
  }])
  const active = sanitizeSession((await restarted.openClip(clip, 5))!.session, clip)!
  expect(readdirSync(folder).filter(n => n.endsWith('.bak'))).toHaveLength(0)
  active.trim.startSec = 1
  expect(await restarted.saveSession(key, active, true)).toBe(2)
  const updated = (await restarted.openClip(clip, 5))!.session
  expect(updated).toMatchObject({ shorts })
  expect(await restarted.saveSession(key, { ...active, shorts: undefined }, true)).toBe(false)
  const earlier = openEarlierShort(active, 'a')!
  await restarted.markExported(key, 2)
  expect((await restarted.list([], false)).clips[0].mark).toBe('exported')
  expect(await restarted.saveSession(key, earlier, false)).toBe(3)
  expect((await restarted.list([], false)).clips[0].mark).toBe('edited')
  const moved = join(root, 'new-name.mkv')
  renameSync(clip, moved)
  const next = make()
  const reopened = (await next.openClip(moved, 5, key))!
  const restored = sanitizeSession(reopened.session, moved)!
  expect(restored).toMatchObject({ ...intro, shorts: { id: 'a', after: [
    { name: 'Middle', edit: { trim: { startSec: 1 } } }, { name: 'Finish', edit: { fps: 30, audioMix: finish.audioMix } }
  ] } })
  expect(await next.saveSession(reopened.key, restored, true)).toBe(4)
  expect((await next.openClip(moved, 5))!.session).toMatchObject({
    shorts: { after: [{ name: 'Middle' }, { edit: finish }] }
  })
  const copies = readdirSync(folder).filter(n => n.endsWith('.bak'))
  expect(copies).toHaveLength(1)
  expect(readFileSync(join(folder, copies[0]))).toEqual(original)
})

it('leaves the old file untouched if its backup fails and allows a retry', async () => {
  const { key } = (await library.openClip(clip, 5))!
  const shorts = { id: 'a', name: 'Intro', before: [], after: [{ id: 'b', name: 'Finish', edit: session() }] }
  await library.saveSession(key, { ...session(), shorts }, true)
  const file = join(root, 'sessions', `${key}.json`)
  const before = readFileSync(file)
  const active = sanitizeSession((await library.openClip(clip, 5))!.session, clip)!
  active.bitrateMbps = 22
  const backup = `${file}.${createHash('sha256').update(before).digest('hex').slice(0, 16)}.bak`
  writeFileSync(backup, 'incomplete')
  expect(await library.saveSession(key, active, true)).toBe(false)
  expect(readFileSync(file)).toEqual(before)
  rmSync(backup)
  // Simulate a failed write after the backup succeeded.
  mkdirSync(file + '.tmp')
  expect(await library.saveSession(key, active, true)).toBe(false)
  expect(readFileSync(file)).toEqual(before)
  expect(readFileSync(backup)).toEqual(before)
  rmSync(file + '.tmp', { recursive: true })
  expect(await library.saveSession(key, active, true)).toBe(2)
  expect(readdirSync(join(root, 'sessions')).filter(n => n.endsWith('.bak'))).toHaveLength(1)
  expect((await library.openClip(clip, 5))!.session).toMatchObject({ bitrateMbps: 22, shorts })
})

it.each(['{"version":1,', 'null'])('can save again after backing up an unreadable list (%s)', async (text) => {
  const { key } = (await library.openClip(clip, 5))!
  const shorts = { id: 'a', name: 'Intro', before: [], after: [{ id: 'b', name: 'Finish', edit: session() }] }
  await library.saveSession(key, { ...session(), shorts }, true)
  const folder = join(root, 'sessions')
  writeFileSync(join(folder, `${key}.json`), text)
  const restarted = make()
  expect((await restarted.openClip(clip, 5))?.session).toBeNull()
  expect(await restarted.saveSession(key, session(), true)).toBe(2)
  const copies = readdirSync(folder).filter(n => n.endsWith('.bak'))
  expect(copies).toHaveLength(1)
  expect(readFileSync(join(folder, copies[0]), 'utf8')).toBe(text)
  expect((await make().openClip(clip, 5))?.session).toMatchObject(session())
})

it('backs up a draft before skipping a damaged sibling', async () => {
  const { key } = (await library.openClip(clip, 5))!
  const shorts = { id: 'a', name: 'Goal', before: [], after: [{ id: 'b', name: 'Replay', edit: {} }] }
  await library.saveSession(key, { ...session(), shorts }, true)
  const reopened = (await make().openClip(clip, 5))!
  expect(sanitizeSession(reopened.session, clip)?.shorts?.after).toEqual([])
  expect(readdirSync(join(root, 'sessions')).some(name => name.endsWith('.bak'))).toBe(true)
})

it('previews one free filename for new recordings and older custom names', async () => {
  const clip = join(rec, 'Lap.mkv')
  expect(await planOutput(clip)).toEqual({ dir: rec, file: 'Lap_short.mp4' })
  writeFileSync(join(rec, 'Lap_short.mp4'), 'saved')
  expect((await planOutput(clip)).file).toBe('Lap_short_2.mp4')
  writeFileSync(join(rec, 'Lap_short_Final turn.mp4'), 'saved')
  writeFileSync(join(rec, 'Lap_short_Final turn_2.mp4.part.mp4'), 'working')
  expect((await planOutput(clip, undefined, 'Final turn')).file).toBe('Lap_short_Final turn_3.mp4')
  expect((await planOutput(clip, undefined, 'Short 2')).file).toBe('Lap_Short 2.mp4')
  expect(readdirSync(rec)).not.toContain('Lap_short_Final turn_3.mp4')
})

it('keeps an existing video even when its name collides during export', async () => {
  expect(shortSuffix('Goal: 2/3?')).toBe('_short_Goal_ 2_3_')
  const part = join(rec, 'new.part.mp4')
  const output = join(rec, 'finished.mp4')
  writeFileSync(part, 'first')
  await publishShort(part, output)
  const retry = join(rec, 'retry.part.mp4')
  writeFileSync(retry, 'second')
  await expect(publishShort(retry, output)).rejects.toMatchObject({ code: 'EEXIST' })
  expect(readFileSync(output, 'utf8')).toBe('first')
})
