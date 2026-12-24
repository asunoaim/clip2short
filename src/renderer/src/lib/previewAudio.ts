/**
 * Preview volume above 100%.
 *
 * `HTMLMediaElement.volume` tops out at 1.0, but the export applies each track's gain with FFmpeg's
 * `volume` filter (up to 2.0 = 200%). To make the preview sound like the export, every preview
 * <video>/<audio> element is routed through a Web Audio GainNode instead.
 *
 * All tracks meet in one limiter, like the export, and the listening level comes after it.
 *
 * Requirements: the element must have `crossOrigin="anonymous"` and the media:// protocol must send
 * CORS headers (see main/index.ts); otherwise Chromium feeds silence into the audio graph.
 */
const MAX_TRACK_GAIN = 2

// Close to the export's limiter. Browsers add make-up gain, which `MAKEUP` cancels.
const LIMIT_DB = -2
const LIMIT_RATIO = 20
const MAKEUP = 10 ** ((0.6 * LIMIT_DB * (1 - 1 / LIMIT_RATIO)) / 20)

let audioContext: AudioContext | null = null
let output: { limiter: DynamicsCompressorNode; volume: GainNode } | null = null
const routes = new WeakMap<HTMLMediaElement, { source: MediaElementAudioSourceNode; gain: GainNode }>()
const unroutable = new WeakSet<HTMLMediaElement>()

function getAudioContext(): AudioContext | null {
  if (audioContext) return audioContext
  try {
    audioContext = new AudioContext({ latencyHint: 'interactive' })
  } catch {
    audioContext = null
  }
  return audioContext
}

function getOutput(ctx: AudioContext) {
  if (output) return output
  const limiter = ctx.createDynamicsCompressor()
  limiter.knee.value = 0
  limiter.attack.value = 0.001
  limiter.release.value = 0.05
  const volume = ctx.createGain()
  limiter.connect(volume).connect(ctx.destination)
  output = { limiter, volume }
  return output
}

function ensureRoute(el: HTMLMediaElement): GainNode | null {
  const existing = routes.get(el)
  if (existing) return existing.gain
  if (unroutable.has(el)) return null
  const ctx = getAudioContext()
  if (!ctx) return null
  try {
    const source = ctx.createMediaElementSource(el)
    const gain = ctx.createGain()
    source.connect(gain).connect(getOutput(ctx).limiter)
    routes.set(el, { source, gain })
    return gain
  } catch {
    unroutable.add(el)
    return null
  }
}

/** `limit` matches the export, which only limits added or boosted tracks. */
export function setPreviewGain(el: HTMLMediaElement, gain: number, volumePercent: number, limit: boolean): void {
  const safe = Number.isFinite(gain) ? Math.max(0, Math.min(MAX_TRACK_GAIN, gain)) : 1
  const volume = volumePercent / 100
  const node = ensureRoute(el)
  if (node && output) {
    if (el.volume !== 1) el.volume = 1
    node.gain.value = safe
    output.limiter.threshold.value = limit ? LIMIT_DB : 0
    output.limiter.ratio.value = limit ? LIMIT_RATIO : 1
    output.volume.gain.value = volume * (limit ? MAKEUP : 1)
  } else {
    el.volume = Math.min(1, safe) * volume
  }
}

/** Call when playback starts; the audio context can start suspended. */
export function resumePreviewAudio(): void {
  if (audioContext && audioContext.state === 'suspended') {
    audioContext.resume().catch(() => {})
  }
}

/** Disconnects an element that is being unmounted so the audio graph doesn't keep it alive. */
export function releasePreviewAudio(el: HTMLMediaElement | null | undefined): void {
  if (!el) return
  const route = routes.get(el)
  if (!route) return
  try {
    route.source.disconnect()
    route.gain.disconnect()
  } catch {
    // Already disconnected
  }
  routes.delete(el)
}
