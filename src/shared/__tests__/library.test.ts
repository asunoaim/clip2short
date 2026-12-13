import { describe, expect, it } from 'vitest'
import {
  findRenamedFrom,
  hasExportName,
  isClipFileName,
  isInsideFolder,
  isSafeSegment,
  markOf,
  parseLibraryFile,
  pickPrunableSessions
} from '../library'

const KEY = '0123456789abcd'
const record = { path: 'D:\\rec\\a.mp4', sizeBytes: 10, mtimeMs: 5, durationSec: 30 }

describe('library rules', () => {
  it('lists videos, never unfinished exports, and knows its own export names', () => {
    for (const ok of ['Replay 2026.mkv', 'a.MP4', 'b.mov', 'a_short.mp4']) expect(isClipFileName(ok)).toBe(true)
    for (const no of ['a_short.mp4.part.mp4', 'x.part.m4a', 'n.txt']) expect(isClipFileName(no)).toBe(false)
    expect(hasExportName('a_short_2.mp4')).toBe(true)
    expect(hasExportName('a_short.mkv')).toBe(false)
  })

  it('keeps reads inside the folder', () => {
    expect(isInsideFolder('D:\\Clips', 'd:\\clips')).toBe(true)
    expect(isInsideFolder('D:\\Clips', 'D:\\clips\\Sample')).toBe(true)
    expect(isInsideFolder('D:\\Clips', 'D:\\Clips2')).toBe(false)
    expect(isInsideFolder('D:\\', 'D:\\any')).toBe(true)
    expect(isInsideFolder('\\\\nas\\share\\c', '\\\\nas\\share\\c\\x')).toBe(true)
    expect(isInsideFolder('D:\\Clips', 'D:\\')).toBe(false)
    for (const bad of ['..', '.', '', 'a\\b', 'a/b', 'C:', 3, null]) expect(isSafeSegment(bad)).toBe(false)
    expect(isSafeSegment('Sample clips')).toBe(true)
  })

  it('shows one mark, and Exported only for the saved revision', () => {
    expect(markOf(undefined)).toBeUndefined()
    expect(markOf(record)).toBeUndefined()
    expect(markOf({ ...record, rev: 1 })).toBeUndefined()
    expect(markOf({ ...record, rev: 2, edited: true })).toBe('edited')
    expect(markOf({ ...record, rev: 2, exportedRev: 2, edited: true })).toBe('exported')
    expect(markOf({ ...record, rev: 3, exportedRev: 2, edited: true })).toBe('edited')
  })

  it('refuses damaged library files', () => {
    const file = {
      version: 1,
      folder: 'D:\\rec',
      ownOutputs: ['d:\\rec\\a_short.mp4'],
      clips: { [KEY]: { ...record, rev: 3, exportedRev: 2 } }
    }
    expect(parseLibraryFile('{oops')).toBeNull()
    expect(parseLibraryFile('{"version":2}')).toBeNull()
    expect(parseLibraryFile(JSON.stringify(file))).toEqual(file)
  })

  it('matches a renamed file only when size, time and length agree', () => {
    const clips = { [KEY]: { ...record, rev: 1 }, '0123456789abce': record }
    const other = 'ffffffffffffff'
    expect(findRenamedFrom(clips, other, { sizeBytes: 10, mtimeMs: 5, durationSec: 30.05 })).toEqual([KEY])
    expect(findRenamedFrom(clips, other, { sizeBytes: 10, mtimeMs: 5, durationSec: 31 })).toEqual([])
  })

  it('never prunes edited sessions or the open clip', () => {
    const sessions = [
      { key: 'a', edited: false, mtimeMs: 1 },
      { key: 'b', edited: true, mtimeMs: 0 },
      { key: 'c', edited: false, mtimeMs: 3 },
      { key: 'd', edited: false, mtimeMs: 2 },
      { key: 'e', edited: false, mtimeMs: 0 }
    ]
    expect(pickPrunableSessions(sessions, 'a', 1)).toEqual(['d', 'e'])
  })
})
