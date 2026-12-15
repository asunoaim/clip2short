import { captionExportIssue, type ShortList, type ShortEdit } from '@shared/session'
import { inCaptionRange } from '@shared/captions'
import type { ClipMetadata, ExportRequest } from '@shared/types'

export function exportName(legacy?: ShortList) {
  if (!legacy || (legacy.name === 'Short 1' && !legacy.before.length && !legacy.after.length)) return undefined
  return legacy.name
}

export function captionSummary(edit: Pick<ShortEdit, 'captions' | 'captionStyle' | 'trim'>, canTranscribe: boolean) {
  const issue = captionExportIssue(edit, canTranscribe)
  if (issue === 'missing') return 'Captions not generated'
  if (issue === 'partial') return 'Partial captions'
  if (!edit.captionStyle.enabled || !edit.captions) return 'Captions off'
  const { trim } = edit
  const visible = edit.captions.words.some(word => !word.deleted && inCaptionRange(word, trim))
  return visible ? 'Captions on' : 'No caption words in range'
}

export function exportRequest(
  clip: ClipMetadata,
  edit: ShortEdit,
  shortName?: string,
  outputDir?: string,
  includeCaptions = true
): ExportRequest {
  const { layout, trim, audioMix, fps, bitrateMbps, captions, captionStyle } = edit
  return {
    clip, shortName, layout, trim, audioMix,
    settings: { fps, bitrateMbps, outputDir },
    captions: includeCaptions && captions && captionStyle.enabled ? { doc: captions, style: captionStyle } : undefined
  }
}
