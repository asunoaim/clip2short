import { createRef, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import type { DraftStatus } from './lib/mediaErrors'
import { App } from './App'
import { ErrorBoundary } from './components/ErrorBoundary'

window.addEventListener('error', (event) => {
  const err = event.error instanceof Error ? event.error : null
  window.clip2short
    ?.logError('renderer:error', err?.message || event.message || 'Unhandled error', err?.stack)
    .catch(() => {})
})

window.addEventListener('unhandledrejection', (event) => {
  const err = event.reason instanceof Error ? event.reason : null
  const msg = err?.message || String(event.reason ?? 'Unhandled promise rejection')
  window.clip2short?.logError('renderer:unhandledrejection', msg, err?.stack).catch(() => {})
})

// Keep the last confirmed state available after a rendering error unmounts the editor.
const recovery = createRef<DraftStatus>()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary recovery={recovery}>
      <App recovery={recovery} />
    </ErrorBoundary>
  </StrictMode>
)
