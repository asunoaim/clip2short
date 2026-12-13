import type { KeyboardEvent } from 'react'

export function navigateOptions(event: KeyboardEvent<HTMLElement>) {
  const keys = ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'Home', 'End']
  if (!keys.includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
  const index = items.indexOf(event.target as HTMLButtonElement)
  if (index < 0) return
  event.preventDefault()
  const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
    : (index + step + items.length) % items.length
  items[next].focus()
  items[next].click()
}

export function boxStep(event: KeyboardEvent) {
  const dx = event.key === 'ArrowLeft' ? -0.005 : event.key === 'ArrowRight' ? 0.005 : 0
  const dy = event.key === 'ArrowUp' ? -0.005 : event.key === 'ArrowDown' ? 0.005 : 0
  if (!dx && !dy) return
  event.preventDefault()
  event.stopPropagation()
  return { dx, dy }
}
