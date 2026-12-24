import { pixelShape, type PreviewStream } from './preview-copy'

/** The size a player shows, after pixel shape and rotation metadata. Encoded sizes stay even. */
export function displaySize(video: PreviewStream): { width: number; height: number; nonSquarePixels?: true } {
  let width = video.width ?? 0
  let height = video.height ?? 0
  const shape = pixelShape(video)
  // Stretch the shorter direction so no recorded detail is thrown away.
  if (shape > 1) width = 2 * Math.round(width * shape / 2)
  else if (shape < 1) height = 2 * Math.round(height / shape / 2)
  const rotation = video.side_data_list?.map((item) => Number((item as { rotation?: unknown }).rotation)).find(Number.isFinite) ?? 0
  if (Math.abs(rotation) % 180 === 90) [width, height] = [height, width]
  return { width, height, ...(shape !== 1 ? { nonSquarePixels: true as const } : {}) }
}
