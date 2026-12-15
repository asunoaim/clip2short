import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('scales each preview track and restores its gain after muting', async () => {
  const gains: { value: number }[] = []
  vi.stubGlobal('AudioContext', class {
    createMediaElementSource() {
      return { connect: (node: GainNode) => node }
    }
    createGain() {
      const gain = { value: 1 }
      gains.push(gain)
      return { gain, connect() {} }
    }
  })
  const { setPreviewGain } = await import('./previewAudio')
  const game = { volume: 1 } as HTMLAudioElement
  const mic = { volume: 1 } as HTMLAudioElement

  setPreviewGain(game, 0.6, 25)
  setPreviewGain(mic, 2, 25)
  expect(gains.map(g => g.value)).toEqual([0.15, 0.5])
  setPreviewGain(mic, 2, 0)
  expect(gains[1].value).toBe(0)
  setPreviewGain(mic, 2, 100)
  expect(gains[1].value).toBe(2)
})

it('turns down playback even when the player cannot boost tracks', async () => {
  const { setPreviewGain } = await import('./previewAudio')
  const video = { volume: 1 } as HTMLVideoElement

  setPreviewGain(video, 2, 30)
  expect(video.volume).toBe(0.3)
  setPreviewGain(video, 1, 0)
  expect(video.volume).toBe(0)
  setPreviewGain(video, 0.6, 100)
  expect(video.volume).toBe(0.6)
})
