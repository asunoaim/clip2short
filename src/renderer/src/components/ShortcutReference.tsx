import { useRef } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { X } from 'lucide-react'

const groups = [
  {
    title: 'Playback',
    rows: [
      ['Play or pause', 'Space'],
      ['Pause', 'K'],
      ['Back or forward 2 seconds', 'J / L'],
      ['Previous or next source frame', '← / →'],
      ['Back or forward 1 second', 'Shift + ← / →']
    ]
  },
  {
    title: 'Trimming',
    rows: [
      ['Set start at playhead', 'I'],
      ['Set end at playhead', 'O'],
      ['Move handle 1 source frame', '← / →'],
      ['Move focused handle 1 second', 'Shift + ← / →'],
      ['Start or End by 1 source frame', '↑ / ↓']
    ]
  },
  {
    title: 'Timeline and preview',
    rows: [
      ['Zoom at pointer on waveform', 'Wheel'],
      ['Pan when zoomed in', 'Shift + Wheel'],
      ['Leave expanded preview', 'Esc']
    ]
  },
  {
    title: 'Sliders and text',
    rows: [
      ['Fine adjustment when available', 'Shift + Drag'],
      ['Reset a slider', 'Double-click'],
      ['Cancel a time or word edit', 'Esc']
    ]
  },
  {
    title: 'Files and edits',
    rows: [
      ['Open recording', 'Ctrl + O'],
      ['Undo', 'Ctrl + Z'],
      ['Redo', 'Ctrl + Shift + Z'],
      ['Export Short', 'Ctrl + E'],
      ['Keyboard shortcuts', '?']
    ]
  },
  {
    title: 'Captions and layout',
    rows: [
      ['Edit focused word', 'Enter'],
      ['Hide or restore focused word', 'Delete'],
      ['Move focused crop or cutout', 'Arrows'],
      ['Resize focused crop or cutout', 'Shift + Arrows'],
      ['Fine crop adjustment', 'Alt + Drag handle'],
      ['Remove focused cutout', 'Delete']
    ]
  }
] as const

export function ShortcutReference({ open, onClose, returnFocus }: {
  open: boolean
  onClose: () => void
  returnFocus: React.RefObject<HTMLElement | null>
}) {
  const title = useRef<HTMLHeadingElement>(null)
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/55" />
        <Dialog.Popup
          initialFocus={title}
          finalFocus={returnFocus}
          className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-32px)] w-[760px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-[var(--border-strong)] bg-[var(--surface-base)] text-[var(--text-primary)]"
        >
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] py-2 pl-4 pr-2">
            <Dialog.Title ref={title} tabIndex={-1} className="text-[15px] font-semibold outline-none">
              Keyboard shortcuts
            </Dialog.Title>
            <Dialog.Close
              aria-label="Close keyboard shortcuts"
              className="flex h-7 items-center gap-2 rounded px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
            >
              <kbd className="font-sans">Esc</kbd>
              <X className="size-4" strokeWidth={1.5} />
            </Dialog.Close>
          </div>
          <div className="grid grid-cols-2 gap-x-8 gap-y-4 p-4">
            {groups.map(({ title, rows }) => (
              <section key={title}>
                <h3 className="mb-1 text-[13px] font-semibold">{title}</h3>
                <dl>
                  {rows.map(([action, keys]) => (
                    <div key={action} className="flex min-h-7 items-center justify-between gap-2 text-[12px]">
                      <dt className="text-[var(--text-secondary)]">{action}</dt>
                      <dd className="flex shrink-0 items-center gap-1">
                        {keys.split(' ').map((key, index) => key === '+' || key === '/' ? (
                          <span key={index} className="text-[var(--text-muted)]">{key}</span>
                        ) : (
                          <kbd key={index} className="min-w-5 rounded border border-[var(--border-strong)] bg-[var(--surface-raised)] px-1 text-center font-sans leading-5">
                            {key}
                          </kbd>
                        ))}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
