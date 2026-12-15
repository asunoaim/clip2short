import type { KeyboardEvent } from 'react'

const ARROW_DIRS = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1]
} as const

export function arrowDirection(event: KeyboardEvent): readonly [number, number] | undefined {
  return ARROW_DIRS[event.key as keyof typeof ARROW_DIRS]
}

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
  const dir = arrowDirection(event)
  if (!dir) return
  event.preventDefault()
  event.stopPropagation()
  return { dx: dir[0] * 0.005, dy: dir[1] * 0.005 }
}

export function blurActive(except?: EventTarget | null): void {
  if (document.activeElement instanceof HTMLElement && document.activeElement !== except) {
    document.activeElement.blur()
  }
}

export function basename(filePath: string): string {
  return filePath.split(/[\\/]/).filter(Boolean).pop() ?? filePath
}

export function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)))
}

const NON_TEXT_INPUT_TYPES = new Set(['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color'])

export function isTextEntryTarget(target: HTMLElement | null): boolean {
  if (!target) return false
  const tag = target.tagName
  if (tag === 'TEXTAREA') return true
  if (tag === 'INPUT') {
    const inputType = (target as HTMLInputElement).type?.toLowerCase() ?? 'text'
    return !NON_TEXT_INPUT_TYPES.has(inputType)
  }
  return target.isContentEditable || target.getAttribute('role') === 'textbox'
}

export function isSelectOrComboboxTarget(target: HTMLElement | null): boolean {
  return Boolean(target && (target.tagName === 'SELECT' || target.getAttribute('role') === 'combobox'))
}

export function isArrowControlTarget(target: HTMLElement | null): boolean {
  if (!target) return false
  if (isSelectOrComboboxTarget(target)) return true
  if (target.tagName === 'INPUT' && (target as HTMLInputElement).type?.toLowerCase() === 'range') return true
  const role = target.getAttribute('role')
  return role === 'slider' || role === 'tab' || target.closest('[data-arrow-keys]') !== null
}
