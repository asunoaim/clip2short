import { captionExportIssue, type NamedShort, type ShortEdit } from '@shared/session'
import { inCaptionRange } from '@shared/captions'
import type { ClipMetadata, ExportRequest, ExportResult } from '@shared/types'

export type RowStatus =
  | { state: 'Waiting' | 'Cancelled' | 'Cancelling' }
  | { state: 'Encoding'; percent: number }
  | { state: 'Failed'; message: string }
  | { state: 'Saved'; path: string }

export function batchProgress(items: Pick<NamedShort, 'id' | 'name'>[], status: Record<string, RowStatus>) {
  const active = items.find(({ id }) => ['Encoding', 'Cancelling'].includes(status[id]?.state))
  const waiting = items.filter(({ id }) => status[id]?.state === 'Waiting').length
  const saved = items.filter(({ id }) => status[id]?.state === 'Saved').length
  const cancelling = active && status[active.id]?.state === 'Cancelling'
  return { active, waiting, saved, cancelling }
}

export function exportName(name: string, multiple: boolean) {
  return !multiple && name === 'Short 1' ? undefined : name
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
  row: Pick<NamedShort, 'name' | 'edit'>,
  multiple: boolean,
  outputDir?: string,
  includeCaptions = true
): ExportRequest {
  const { layout, trim, audioMix, fps, bitrateMbps, captions, captionStyle } = row.edit
  return {
    clip, shortName: exportName(row.name, multiple), layout, trim, audioMix,
    settings: { fps, bitrateMbps, outputDir },
    captions: includeCaptions && captions && captionStyle.enabled ? { doc: captions, style: captionStyle } : undefined
  }
}

export class ShortQueue {
  private waiting = new Map<string, ExportRequest>()
  private current?: { id: string; job: string; cancelling: boolean }

  constructor(
    private api: {
      exportShort(request: ExportRequest, job: string): Promise<ExportResult>
      cancelJob(job: string): Promise<unknown>
    },
    private update: (id: string, status: RowStatus) => void
  ) {}

  progress(job: string, percent: number) {
    if (this.current?.job === job && !this.current.cancelling) {
      this.update(this.current.id, { state: 'Encoding', percent })
    }
  }

  cancel(id: string) {
    if (this.waiting.delete(id)) this.update(id, { state: 'Cancelled' })
    if (this.current?.id === id && !this.current.cancelling) {
      this.current.cancelling = true
      this.update(id, { state: 'Cancelling' })
      void this.api.cancelJob(this.current.job).catch(() => {})
    }
  }

  async run(requests: Map<string, ExportRequest>) {
    if (this.current || !requests.size) return false
    this.waiting = structuredClone(requests)
    for (const id of requests.keys()) this.update(id, { state: 'Waiting' })
    let completed = 0
    for (const [id, request] of this.waiting) {
      this.waiting.delete(id)
      const job = crypto.randomUUID()
      this.current = { id, job, cancelling: false }
      this.update(id, { state: 'Encoding', percent: 0 })
      try {
        const result = await this.api.exportShort(request, job)
        this.update(id, { state: 'Saved', path: result.outputPath })
        completed++
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.update(id, this.current.cancelling || message.includes('CANCELLED')
          ? { state: 'Cancelled' } : { state: 'Failed', message })
      } finally {
        this.current = undefined
      }
    }
    return completed === requests.size
  }
}
