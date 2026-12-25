import type { ColorDefaults } from '@shared/types'
import type { PreviewStream } from './preview-copy'

const missing = (tag?: string) => !tag || ['unknown', 'unspecified', 'reserved'].includes(tag)

/** Fills in colour tags the recording lacks, using the same size rule as common video players. */
export function colorDefaults(video: PreviewStream): { colorDefaults?: ColorDefaults } {
  const { width = 0, height = 0, pix_fmt = '', color_space, color_primaries, color_transfer } = video
  // RGB needs no matrix. BT.2020 and HDR recordings should not gain BT.709 tags.
  const rgb = /^(gbr|rgb|bgr|argb|abgr|0rgb|0bgr|pal8)/.test(pix_fmt) || color_space === 'gbr'
  if (color_space?.startsWith('bt2020') || color_primaries === 'bt2020' ||
    color_transfer === 'smpte2084' || color_transfer === 'arib-std-b67') return {}
  const hd = Math.max(width, height) >= 1280 || Math.min(width, height) > 576
  const defaults: ColorDefaults = {
    ...(!rgb && missing(color_space) ? { colorspace: hd ? 'bt709' : 'smpte170m' } : {}),
    ...(missing(color_primaries) ? { color_primaries: 'bt709' } : {}),
    ...(missing(color_transfer) ? { color_trc: 'bt709' } : {})
  }
  return Object.keys(defaults).length ? { colorDefaults: defaults } : {}
}
