import type { LayoutConfig, LayoutMode } from '@shared/types'
import { OUTPUT_ASPECT } from '@shared/layout'

export const layoutNames: Record<LayoutMode, string> = {
  split: 'Split', pip: 'Floating cam', 'wide-blur': 'Wide blur', blur: 'Fit with blur', full: 'Fill frame'
}

export function fillDescription(aspect: number) {
  if (Math.abs(aspect - OUTPUT_ASPECT) < 0.001) return 'Whole frame'
  return aspect > OUTPUT_ASPECT ? 'Crops sides' : 'Crops height'
}

export function framingHelp({ mode, gameplayRect, wideBlurShowCam }: LayoutConfig) {
  if (mode === 'blur') return 'The whole video fits. Adjust Background Blur to soften the space around it.'

  const wholeFrame = gameplayRect.w >= 0.999 && gameplayRect.h >= 0.999
  const duration = 'The same crop applies from start to finish.'
  if (mode === 'full') {
    const action = wholeFrame
      ? 'The whole picture fits. Drag a corner of the blue box on the original video to zoom in.'
      : 'Drag the blue box on the original video. Only the area inside it appears in the Short.'
    return `${action} ${duration}`
  }

  const boxes = 'On the original video, frame the game with the blue box and the camera with the pink box.'
  const placement = 'Move or resize the camera in the preview.'
  if (mode === 'split') return `${boxes} Drag the divider in the preview to change the camera height. ${duration}`
  if (mode === 'pip') return `${boxes} ${placement} ${duration}`

  const camera = wideBlurShowCam === false
    ? 'Turn on Show camera to add a camera.'
    : `Frame the camera with the pink box on the original video. ${placement}`
  return `Adjust Gameplay Height to change how much space the game fills. ${camera} ${duration}`
}
