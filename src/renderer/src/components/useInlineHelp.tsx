import { useId, useState } from 'react'
import { CircleHelp } from 'lucide-react'

export function useInlineHelp(label: string, text: string) {
  const id = useId()
  const [open, setOpen] = useState(false)

  return {
    button: (
      <button
        type="button"
        data-inline-help
        aria-label={label + ' help'}
        aria-expanded={open}
        aria-controls={id}
        className="grid size-6 shrink-0 place-items-center rounded focus-visible:-outline-offset-2 text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] aria-expanded:bg-[var(--accent)]/15 aria-expanded:text-[var(--accent)]"
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (open && event.key === 'Escape') {
            event.stopPropagation()
            setOpen(false)
          }
        }}
      >
        <CircleHelp className="size-4" aria-hidden />
      </button>
    ),
    description: (
      <p id={id} hidden={!open} className="mt-2 text-pretty leading-relaxed text-[var(--text-secondary)]">
        {text}
      </p>
    )
  }
}
