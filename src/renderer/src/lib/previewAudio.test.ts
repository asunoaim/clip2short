import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('scales each preview track and restores its gain after muting', async () => {
  const gains: { value: number }[] = []
  const limiter = { knee: { value: 0 }, attack: { value: 0 }, release: { value: 0 }, threshold: { value: 0 }, ratio: { value: 0 }, connect: (node: GainNode) => node }
  vi.stubGlobal('AudioContext', class {
    createMediaElementSource() {
      return { connect: (node: GainNode) => node }
    }
    createDynamicsCompressor() {
      return limiter
    }
    createGain() {
      const gain = { value: 1 }
      gains.push(gain)
      return { gain, connect: (node: unknown) => node }
    }
  })
  const { setPreviewGain } = await import('./previewAudio')
  const game = { volume: 1 } as HTMLAudioElement
  const mic = { volume: 1 } as HTMLAudioElement

  setPreviewGain(game, 0.6, 25, true)
  setPreviewGain(mic, 2, 25, true)
  // Track levels go into the limiter. The listening level comes after it.
  const [first, volume, second] = gains
  expect([first.value, second.value]).toEqual([0.6, 2])
  expect(volume.value).toBeCloseTo(0.25 * 0.877, 3)
  expect([limiter.threshold.value, limiter.ratio.value]).toEqual([-2, 20])
  setPreviewGain(mic, 2, 0, true)
  expect(volume.value).toBe(0)
  setPreviewGain(mic, 1, 100, false)
  expect([second.value, volume.value, limiter.ratio.value]).toEqual([1, 1, 1])
})

it('turns down playback even when the player cannot boost tracks', async () => {
  const { setPreviewGain } = await import('./previewAudio')
  const video = { volume: 1 } as HTMLVideoElement

  setPreviewGain(video, 2, 30, true)
  expect(video.volume).toBe(0.3)
  setPreviewGain(video, 1, 0, false)
  expect(video.volume).toBe(0)
  setPreviewGain(video, 0.6, 100, false)
  expect(video.volume).toBe(0.6)
})
