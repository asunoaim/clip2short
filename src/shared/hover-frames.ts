import { clamp } from './layout'

export const HOVER_COLUMNS = 10
export const HOVER_TILE_WIDTH = 240
export const HOVER_TILE_HEIGHT = 136
const MAX_TILES = 240
/** Up to this length, decoding every preview frame is quick and gives more pictures per second */
const DENSE_LIMIT_SEC = 60

interface HoverSheet {
  /** Pictures per second of recording */
  rate: number
  rows: number
  /** Only read keyframes, so long recordings stay quick */
  keyframesOnly: boolean
}

/** One picture holding evenly spaced frames of the whole recording. */
export function hoverSheet(durationSec: number): HoverSheet {
  const duration = Math.max(0.1, durationSec)
  const keyframesOnly = duration > DENSE_LIMIT_SEC
  const rate = Math.min(keyframesOnly ? 2 : 10, MAX_TILES / duration)
  return { rate, rows: Math.ceil(clamp(Math.ceil(duration * rate), 1, MAX_TILES) / HOVER_COLUMNS), keyframesOnly }
}

/**
 * The tile that covers a time, counted left to right and then down. FFmpeg's fps filter fills
 * each tile with the frame from its middle, so rounding here would show a later moment.
 */
export function hoverTile(sheet: HoverSheet, sec: number): number {
  return clamp(Math.floor(sec * sheet.rate), 0, sheet.rows * HOVER_COLUMNS - 1)
}

export function buildHoverSheetArgs(proxyPath: string, outputPath: string, durationSec: number): string[] {
  const { rate, rows, keyframesOnly } = hoverSheet(durationSec)
  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-threads', '2', ...(keyframesOnly ? ['-skip_frame', 'nokey'] : []),
    '-i', proxyPath, '-an', '-frames:v', '1', '-threads', '2',
    '-vf', [
      `fps=${rate.toFixed(6)}:start_time=0`,
      `scale=${HOVER_TILE_WIDTH}:${HOVER_TILE_HEIGHT}:force_original_aspect_ratio=decrease:force_divisible_by=2`,
      // Repeat the last frame so the sheet is always full, even when the video ends early.
      'tpad=stop=-1:stop_mode=clone',
      `tile=${HOVER_COLUMNS}x${rows}`
    ].join(','),
    '-q:v', '5', '-f', 'mjpeg', outputPath
  ]
}
