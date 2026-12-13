export interface HistoryStack<T> {
  past: T[]
  present: T
  future: T[]
}

export function createHistory<T>(initial: T): HistoryStack<T> {
  return { past: [], present: initial, future: [] }
}

/** Park the active stack while editing another Short in the same recording. */
export function switchShortHistory<T>(
  inactive: Map<string, HistoryStack<T>>,
  rows: { id: string }[],
  activeId: string,
  active: HistoryStack<T>,
  nextId: string,
  initial: T
): HistoryStack<T> {
  const remaining = new Set(rows.map(row => row.id))
  for (const id of inactive.keys()) if (!remaining.has(id)) inactive.delete(id)
  if (nextId === activeId) return active
  if (remaining.has(activeId)) inactive.set(activeId, active)
  const next = inactive.get(nextId) ?? createHistory(initial)
  inactive.delete(nextId)
  return next
}

export function pushHistory<T>(stack: HistoryStack<T>, next: T, maxEntries = 60): HistoryStack<T> {
  const past = [...stack.past, stack.present]
  if (past.length > maxEntries) {
    past.shift()
  }
  return { past, present: next, future: [] }
}

export function undoHistory<T>(stack: HistoryStack<T>): HistoryStack<T> {
  if (stack.past.length === 0) return stack
  const previous = stack.past[stack.past.length - 1]
  return {
    past: stack.past.slice(0, -1),
    present: previous,
    future: [stack.present, ...stack.future]
  }
}

export function redoHistory<T>(stack: HistoryStack<T>): HistoryStack<T> {
  if (stack.future.length === 0) return stack
  const next = stack.future[0]
  return {
    past: [...stack.past, stack.present],
    present: next,
    future: stack.future.slice(1)
  }
}

/** Apply a late default to every undo and redo entry without adding an edit. */
export function mapHistory<T>(stack: HistoryStack<T>, update: (entry: T) => T): HistoryStack<T> {
  return {
    past: stack.past.map(update),
    present: update(stack.present),
    future: stack.future.map(update)
  }
}
