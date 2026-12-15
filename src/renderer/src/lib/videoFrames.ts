/** Subscribes to decoded video frames (via rVFC when available) and seek/ready events. */
export function subscribeVideoFrames(videoEl: HTMLVideoElement, onFrame: () => void): () => void {
  let active = true
  let vfcHandle: number | null = null
  const hasRvfc = typeof videoEl.requestVideoFrameCallback === 'function'

  const ensureRvfc = () => {
    if (!active || !hasRvfc || vfcHandle !== null) return
    vfcHandle = videoEl.requestVideoFrameCallback(() => {
      vfcHandle = null
      onFrame()
      ensureRvfc()
    })
  }

  const events = hasRvfc ? ['loadeddata', 'canplay', 'seeked'] : ['loadeddata', 'canplay', 'seeked', 'timeupdate']
  for (const ev of events) videoEl.addEventListener(ev, onFrame)
  videoEl.addEventListener('play', ensureRvfc)
  videoEl.addEventListener('playing', ensureRvfc)
  ensureRvfc()

  return () => {
    active = false
    for (const ev of events) videoEl.removeEventListener(ev, onFrame)
    videoEl.removeEventListener('play', ensureRvfc)
    videoEl.removeEventListener('playing', ensureRvfc)
    if (vfcHandle !== null && 'cancelVideoFrameCallback' in videoEl) {
      videoEl.cancelVideoFrameCallback(vfcHandle)
    }
  }
}
