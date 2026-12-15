import { clamp, OUTPUT_HEIGHT, OUTPUT_WIDTH } from './layout'
import type { ClipMetadata, ExportFrameRate } from './types'

type QualitySource = Pick<ClipMetadata, 'width' | 'height' | 'fps' | 'videoCodec' | 'videoBitrateBps'>

export const MIN_VIDEO_MBPS = 4
export const MAX_VIDEO_MBPS = 40

/** The encoder accepts whole Mbps. Keep the saved target and the actual request in sync. */
export function videoMbps(target: number): number {
  return clamp(Math.round(target), MIN_VIDEO_MBPS, MAX_VIDEO_MBPS)
}

export function qualityRange(source: QualitySource, fps: ExportFrameRate) {
  const sourceFps = Number.isFinite(source.fps) && source.fps > 0 ? source.fps : fps
  const motionFps = Math.min(fps, sourceFps)
  const roundedFps = Math.round(motionFps)
  // Repeated pictures need little extra data. These are conservative warning points for
  // motion at 1080 × 1920, based on noisy moving test patterns at 30, 60 and 120 fps.
  const [fallback, warnBelow] = roundedFps > 60 ? [24, 14]
    : roundedFps > 30 ? [16, 9]
    : roundedFps >= 24 ? [10, 6]
    : [8, 5]
  const bits = source.videoBitrateBps
  const pixels = source.width * source.height
  let recommended = fallback
  if (bits && Number.isFinite(bits) && bits > 0 && pixels > 0) {
    // Match video data per pixel and frame. Upscaling can't restore lost detail.
    const scale = Math.min(2, OUTPUT_WIDTH * OUTPUT_HEIGHT / pixels)
    const matched = bits / 1e6 * scale * motionFps / sourceFps
    // Allow room for the second compression pass. Other formats can store more
    // detail than H.264 at the same rate, so keep at least the fallback for them.
    const floor = source.videoCodec === 'h264' ? Math.ceil(fallback * 0.75) : fallback
    // A very high recording rate can waste space after the crop and resize.
    recommended = videoMbps(clamp(matched, floor, fallback * 1.5))
  }
  return { recommended, warnBelow }
}

/** A draft remembers the reduction so changing frame rate can adjust the target. */
export function qualityFor(source: QualitySource, fps: ExportFrameRate, qualityRatio = 1) {
  const { recommended } = qualityRange(source, fps)
  return { bitrateMbps: videoMbps(recommended * qualityRatio), qualityRatio }
}
