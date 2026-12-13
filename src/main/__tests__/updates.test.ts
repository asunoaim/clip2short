import { afterEach, expect, it, vi } from 'vitest'
import { checkForUpdates } from '../updates'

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
