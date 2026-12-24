import { OUTPUT_HEIGHT, OUTPUT_WIDTH } from './layout'

/** Approximate percentages of the picture. App controls vary by device and caption length. */
export const PLATFORM_GUIDES = {
  Shorts: { top: 9, bottom: 21, right: 17, actionsTop: 42 },
  TikTok: { top: 11, bottom: 25, right: 18, actionsTop: 34 },
  Reels: { top: 12, bottom: 23, right: 16, actionsTop: 48 }
}

const largest = (side: 'top' | 'bottom' | 'right') =>
  Math.max(...Object.values(PLATFORM_GUIDES).map((guide) => guide[side])) / 100

/** The part of a Short that stays visible on all three platforms. Text is centered, so both sides match. */
export const SAFE_TEXT = {
  top: OUTPUT_HEIGHT * largest('top'),
  bottom: OUTPUT_HEIGHT * (1 - largest('bottom')),
  width: Math.floor(OUTPUT_WIDTH * (1 - 2 * largest('right')))
}
