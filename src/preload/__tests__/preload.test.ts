import { expect, it, vi } from 'vitest'
import type { Clip2ShortApi } from '@shared/types'
import { sanitizeCloseGuardState } from '@shared/close-guard'

const electron = vi.hoisted(() => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
  ipcRenderer: { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn(), send: vi.fn() },
  webUtils: {}
}))
vi.mock('electron', () => electron)

it('passes every close guard field to the main process, including a running save', async () => {
  await import('../index')
  const api = electron.contextBridge.exposeInMainWorld.mock.calls[0][1] as Clip2ShortApi
  const state = { updateBlocked: true, isSaving: true, hasUnexportedEdits: true, isExporting: true, fileName: 'a.mp4' }
  api.setCloseGuard(state)
  const [channel, sent] = electron.ipcRenderer.send.mock.calls[0]
  expect(channel).toBe('app:set-close-guard')
  expect(sanitizeCloseGuardState(sent)).toEqual(state)
})
