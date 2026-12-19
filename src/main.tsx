import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'

import { App } from './ui/App'
import './index.css'

const container = document.getElementById('root')
if (!container) {
  throw new Error('Missing #root element in index.html')
}

// One source of truth for the mount path: `base` in vite.config.ts.
const basename = import.meta.env.BASE_URL.replace(/\/+$/, '') || '/'

// Mirrors the key in public/404.html. That file parks the requested route here because a
// static host answers an unknown deep path with its 404 page; consumed before the first
// render so the router reads the restored location instead of the mount point.
const DEEP_LINK_KEY = 'tabelform:deep-link:v1'

function restoreDeepLink(): void {
  let pending: string | null
  try {
    pending = window.sessionStorage.getItem(DEEP_LINK_KEY)
    if (pending !== null) {
      window.sessionStorage.removeItem(DEEP_LINK_KEY)
    }
  } catch {
    // A blocked storage area only costs the deep link; the mount point still loads.
    return
  }
  if (pending === null || pending.length > 512 || !/^\/(?!\/)/.test(pending)) {
    return
  }
  const target = (basename === '/' ? '' : basename) + pending
  if (target !== window.location.pathname) {
    window.history.replaceState(null, '', target)
  }
}

restoreDeepLink()

createRoot(container).render(
  <StrictMode>
    <BrowserRouter basename={basename}>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
