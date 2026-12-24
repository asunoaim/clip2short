import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { getDefaultCaptionStyle } from '@shared/captions'
import { getDefaultLayout } from '@shared/layout'
import type { SavedPreset } from '@shared/types'
import { PresetsStore } from '../presets-store'

let root: string
let file: string
let store: PresetsStore
const preset = (id: string): SavedPreset => ({
  id, name: `Game ${id}`, resolutionKey: '1920x1080', layout: getDefaultLayout('split'),
  captionStyle: getDefaultCaptionStyle('split'), updatedAt: '2026-01-01T00:00:00.000Z'
})
const ids = () => store.list().map((item) => item.id)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'c2s-presets-test-'))
  file = join(root, 'presets.json')
  store = new PresetsStore(root)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('keeps every preset past the old limit of 32', () => {
  for (let i = 0; i < 40; i++) store.save(preset(String(i)))
  expect(ids()).toHaveLength(40)
  expect(ids()).toContain('0')
})

it('recovers the previous copy and keeps the damaged file', () => {
  store.save(preset('a'))
  store.save(preset('b'))
  store.save(preset('c'))
  const damaged = readFileSync(file, 'utf8').slice(0, 50)
  writeFileSync(file, damaged)
  expect(ids()).toEqual(['b', 'a'])
  store.save(preset('d'))
  expect(ids()).toEqual(['d', 'b', 'a'])
  const kept = readdirSync(root).find((name) => name.endsWith('.damaged'))!
  expect(readFileSync(join(root, kept), 'utf8')).toBe(damaged)
})

it('treats a file with an unusable preset as damaged instead of dropping it', () => {
  writeFileSync(file, JSON.stringify([preset('a'), { id: 'broken' }]))
  store.save(preset('b'))
  expect(ids()).toEqual(['b'])
  expect(readdirSync(root).some((name) => name.endsWith('.damaged'))).toBe(true)
})

it('reports a failed write and leaves the saved presets alone', () => {
  store.save(preset('a'))
  mkdirSync(`${file}.tmp`)
  expect(() => store.save(preset('b'))).toThrow()
  expect(() => store.remove('a')).toThrow()
  expect(ids()).toEqual(['a'])
})
