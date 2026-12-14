import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const { checkFiles, checkPublished } = createRequire(import.meta.url)('../../../scripts/verify-release.cjs')
const name = 'Clip2Short-Setup-1.2.3-x64.exe'
const notes = 'https://github.com/asunoaim/clip2short/releases/tag/v1.2.3'
const url = 'https://github.com/asunoaim/clip2short/releases/download/v1.2.3/' + name

afterEach(() => vi.unstubAllGlobals())

it('reports the file with the stale version, including a stale checksum example', ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'release-files-'))
  onTestFinished(() => rmSync(root, { force: true, recursive: true }))
  mkdirSync(join(root, 'docs'))
  const write = (file: string, value: string) => writeFileSync(join(root, file), value)
  const version = '1.2.3'
  write('package.json', JSON.stringify({ version }))
  write('package-lock.json', JSON.stringify({ version, packages: { '': { version } } }))
  write('electron-builder.config.cjs', 'module.exports = { win: { artifactName: "' + name + '" } }')
  const readme = '[Download Clip2Short](' + url + ') [Release notes and checksum](' + notes + ')'
  const guide = '[1.2.3 release](' + notes + ') ' + name + ' Get-FileHash ' + name
  write('README.md', readme)
  write('docs/install.md', guide)
  expect(checkFiles(root)).toEqual({ tag: 'v1.2.3', name, url, notes })
  write('README.md', readme.replace('v1.2.3', 'v1.2.2'))
  expect(() => checkFiles(root)).toThrow('README.md download')
  write('docs/install.md', guide.replace('Get-FileHash ' + name, 'Get-FileHash wrong.exe'))
  expect(() => checkFiles(root)).toThrow('docs/install.md')
  write('package-lock.json', '{}')
  expect(() => checkFiles(root)).toThrow('package-lock.json')
})

it('compares downloaded bytes with both published checksums', async () => {
  const hash = createHash('sha256').update('good').digest('hex')
  const asset = { name, size: 4, digest: 'sha256:' + hash, browser_download_url: url }
  const release = { tag_name: 'v1.2.3', html_url: notes, body: 'Notes', assets: [asset] }
  const expected = { tag: 'v1.2.3', name, url, notes }
  for (const [actual, listed] of [['oops', hash], ['good', '0'.repeat(64)]]) {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json(release))
      .mockResolvedValueOnce(new Response(listed + '  ' + name))
      .mockResolvedValueOnce(new Response(actual)))
    await expect(checkPublished(expected)).rejects.toThrow('checksums')
  }
})
