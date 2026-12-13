/**
 * Lightweight pub/sub playback clock kept outside React root state so video playback and scrubbing
 * never trigger full-App re-renders. Only the playhead/timecode and active transcript word listen.
 */
export class PlaybackClock {
  private timeSec = 0
  private readonly listeners = new Set<(timeSec: number) => void>()

  get(): number {
    return this.timeSec
  }

  set(nextSec: number): void {
    if (!Number.isFinite(nextSec)) return
    const safe = Math.max(0, nextSec)
    if (safe === this.timeSec) return
    this.timeSec = safe
    for (const listener of this.listeners) {
      listener(safe)
    }
  }

  subscribe(listener: (timeSec: number) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}
