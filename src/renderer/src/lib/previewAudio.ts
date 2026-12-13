/**
 * Preview volume above 100%.
 *
 * `HTMLMediaElement.volume` tops out at 1.0, but the export applies each track's gain with FFmpeg's
 * `volume` filter (up to 2.0 = 200%). To make the preview sound like the export, every preview
 * <video>/<audio> element is routed through a Web Audio GainNode instead.
 *
 * Requirements: the element must have `crossOrigin="anonymous"` and the media:// protocol must send
 * CORS headers (see main/index.ts); otherwise Chromium feeds silence into the audio graph.
 */
export const MAX_TRACK_GAIN = 2

let audioContext: AudioContext | null = null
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

function ensureRoute(el: HTMLMediaElement): GainNode | null {
  const existing = routes.get(el)
  if (existing) return existing.gain
  if (unroutable.has(el)) return null
  const ctx = getAudioContext()
  if (!ctx) return null
  try {
    const source = ctx.createMediaElementSource(el)
    const gain = ctx.createGain()
    source.connect(gain).connect(ctx.destination)
    routes.set(el, { source, gain })
    return gain
  } catch {
    unroutable.add(el)
    return null
  }
}

/** Sets an element's preview loudness (0..2). Falls back to `el.volume` (max 100%) if Web Audio is unavailable. */
export function setPreviewGain(el: HTMLMediaElement, gain: number): void {
  const safe = Number.isFinite(gain) ? Math.max(0, Math.min(MAX_TRACK_GAIN, gain)) : 1
  const node = ensureRoute(el)
  if (node) {
    if (el.volume !== 1) el.volume = 1
    node.gain.value = safe
  } else {
    el.volume = Math.min(1, safe)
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
