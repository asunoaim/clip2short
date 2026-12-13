import type { CaptionDocument, CaptionStyleId } from '@shared/types'
import { CAPTION_STYLES } from '@shared/caption-renderer'
import { collectTranscriptText } from '@shared/captions'

let stylesheetsPromise: Promise<void> | null = null
const loadedStyles = new Set<string>()

/** Lazily loads the four bundled caption font stylesheets off initial app boot. */
export function loadCaptionFontStylesheets(): Promise<void> {
  if (!stylesheetsPromise) {
    stylesheetsPromise = Promise.all([
      import('@fontsource/montserrat/800.css'),
      import('@fontsource/montserrat/900.css'),
      import('@fontsource/rubik/800.css'),
      import('@fontsource/bangers/400.css')
    ])
      .then(() => undefined)
      .catch(() => {
        stylesheetsPromise = null
      })
  }
  return stylesheetsPromise
}

export function isCaptionFontLoaded(styleId: CaptionStyleId): boolean {
  return loadedStyles.has(styleId)
}

/**
 * Ensures the bundled font for `styleId` is loaded before preview captions draw, so the first
 * painted frame never flashes in a system fallback font.
 */
export async function ensureCaptionFontLoaded(
  styleId: CaptionStyleId,
  doc?: CaptionDocument | null
): Promise<boolean> {
  await loadCaptionFontStylesheets()
  const meta = CAPTION_STYLES[styleId] ?? CAPTION_STYLES.pop
  const transcriptChars = doc ? collectTranscriptText(doc).slice(0, 256) : ''
  const sampleText = `AaBbZz09ÄÖÜäöüéñãłřğ!?.,' ${transcriptChars}`
  const faceSpec = `${meta.fontWeight} ${meta.baseFontSize}px "${meta.fontFamily}"`

  if (typeof document === 'undefined' || !('fonts' in document)) {
    loadedStyles.add(styleId)
    return true
  }

  try {
    if (!document.fonts.check(faceSpec, sampleText.slice(0, 32))) {
      await document.fonts.load(faceSpec, sampleText)
    }
    loadedStyles.add(styleId)
    return true
  } catch {
    loadedStyles.add(styleId)
    return false
  }
}
