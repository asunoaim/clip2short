import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { checkForUpdates, downloadUpdate } from '../updates'

afterEach(() => {
  vi.unstubAllGlobals()
})

it.each([
  ['v0.2.9', null],
  ['v0.2.10', null],
  ['v0.2.11', '0.2.11'],
  ['v0.10.0', '0.10.0'],
  ['1.0.0', '1.0.0']
])('checks release %s against the installed version', async (tag_name, update) => {
  vi.stubGlobal('fetch', async () => Response.json({ tag_name }))
  expect(await checkForUpdates('0.2.10')).toEqual({ current: '0.2.10', update })
})

it.each([
  { tag_name: 'v1.0.0', prerelease: true },
  { tag_name: 'v1.0.0', draft: true },
  { tag_name: 'v1.0.0-beta' },
  { tag_name: 'ffmpeg-lgpl' },
  {}
])('rejects invalid or unpublished releases %j', async (release) => {
  vi.stubGlobal('fetch', async () => Response.json(release))
  await expect(checkForUpdates('0.2.0')).rejects.toThrow()
})

it('allows another check after GitHub rejects a request', async () => {
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ tag_name: 'v0.3.0' })))
  await expect(checkForUpdates('0.2.0')).rejects.toThrow()
  expect((await checkForUpdates('0.2.0')).update).toBe('0.3.0')
})

const installer = {
  name: 'Clip2Short-Setup-0.3.0-x64.exe',
  digest: 'sha256:' + createHash('sha256').update('test').digest('hex'),
  size: 4
}

async function fixture(asset = installer, body = 'test') {
  const dir = await mkdtemp(join(tmpdir(), 'clip2short-update-'))
  const file = join(dir, 'setup.exe')
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ tag_name: 'v0.3.0', assets: [asset] }))
    .mockResolvedValueOnce(new Response(body))
  vi.stubGlobal('fetch', request)
  return { file, request, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

it('downloads the selected Windows installer and verifies the bytes', async ({ onTestFinished }) => {
  const { file, request, cleanup } = await fixture()
  onTestFinished(cleanup)
  const progress = vi.fn()
  await downloadUpdate('0.2.0', '0.3.0', file, progress)
  expect(request.mock.calls[1][0]).toBe(
    'https://github.com/asunoaim/clip2short/releases/download/v0.3.0/Clip2Short-Setup-0.3.0-x64.exe'
  )
  expect(await readFile(file, 'utf8')).toBe('test')
  expect(progress).toHaveBeenLastCalledWith(100)
})

it.each(['bad!', 'cut', 'extra'])('removes a damaged download %s', async (body) => {
  const { file, cleanup } = await fixture(installer, body)
  try {
    await expect(downloadUpdate('0.2.0', '0.3.0', file, vi.fn())).rejects.toThrow()
    expect(existsSync(file)).toBe(false)
  } finally {
    await cleanup()
  }
})

it.each([
  ['0.4.0', installer],
  ['0.3.0', { ...installer, digest: '' }],
  ['0.3.0', { ...installer, name: 'other.exe' }]
] as const)('rejects a changed release or invalid asset for %s', async (version, asset) => {
  const { file, request, cleanup } = await fixture(asset)
  try {
    await expect(downloadUpdate('0.2.0', version, file, vi.fn())).rejects.toThrow()
    expect(request).toHaveBeenCalledTimes(1)
  } finally {
    await cleanup()
  }
})
