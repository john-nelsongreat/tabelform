import { useEffect, useRef } from 'react'
import { NavLink, Route, Routes, useLocation } from 'react-router-dom'

import { CleanPage } from './CleanPage'
import { CleaningSessionProvider } from './cleaning-session'
import { ComputeEngineProvider } from './compute/ComputeEngineProvider'
import { ErrorBoundary } from './ErrorBoundary'
import { Home } from './Home'
import { ImportPage } from './ImportPage'
import { ImportSessionProvider } from './import-session'
import { NotFound } from './NotFound'
import { RecipesPage } from './RecipesPage'
import { RecipeStoreProvider } from './recipes/RecipeStoreProvider'
import { ReplayPage } from './replay/ReplayPage'

const ERROR_TITLE = 'Error - CleanSheet'

const ROUTE_TITLES: Record<string, string> = {
  '/': 'CleanSheet',
  '/import': 'Import - CleanSheet',
  '/clean': 'Cleaning - CleanSheet',
  '/recipes': 'Recipes - CleanSheet',
}

function routeTitle(pathname: string): string {
  if (pathname.startsWith('/replay/')) return 'Replay - CleanSheet'
  return ROUTE_TITLES[pathname] ?? 'Not found - CleanSheet'
}

/**
 * Sets the document title and moves focus to the route's heading after in-app navigation.
 * The ref keeps the first render from stealing focus on page load, and keeps the
 * StrictMode double effect from focusing twice.
 */
function RouteMeta() {
  const { pathname } = useLocation()
  const lastPath = useRef<string | null>(null)

  useEffect(() => {
    // The error boundary's fallback wins over the route title whenever it is mounted.
    const errored = document.querySelector<HTMLElement>('#main [data-error-screen]') !== null
    document.title = errored ? ERROR_TITLE : routeTitle(pathname)
    const previous = lastPath.current
    lastPath.current = pathname
    if (previous === null || previous === pathname) return
    const heading = document.querySelector<HTMLElement>('#main h1')
    heading?.focus()
  }, [pathname])

  return null
}

const NAV_LINK =
  'rounded-sm px-1 py-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500'
const NAV_LINK_IDLE = 'text-slate-600 hover:text-slate-900'
const NAV_LINK_ACTIVE = 'font-semibold text-slate-900 underline underline-offset-4'

const NAV_ITEMS: { to: string; label: string; end: boolean }[] = [
  { to: '/', label: 'Home', end: true },
  { to: '/import', label: 'Import', end: false },
  { to: '/clean', label: 'Cleaning', end: false },
  { to: '/recipes', label: 'Recipes', end: false },
]

/**
 * The boundary is keyed by pathname, so navigating away from a crashed page
 * unmounts the error screen and starts the next route with a clean slate.
 */
function RoutedContent() {
  const { pathname } = useLocation()
  return (
    <ErrorBoundary key={pathname}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/import" element={<ImportPage />} />
        <Route path="/clean" element={<CleanPage />} />
        <Route path="/recipes" element={<RecipesPage />} />
        <Route path="/replay/:recipeId" element={<ReplayPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </ErrorBoundary>
  )
}

export function App() {
  return (
    <RecipeStoreProvider>
      <ComputeEngineProvider>
        <ImportSessionProvider>
          <CleaningSessionProvider>
            <RouteMeta />
            <div className="flex min-h-dvh flex-col">
              <header className="border-b border-slate-200 bg-white">
                <div className="mx-auto flex w-full max-w-2xl flex-wrap items-center gap-x-5 gap-y-2 px-6 py-3">
                  <a
                    href="#main"
                    className="sr-only rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white focus:not-sr-only focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
                  >
                    Skip to main content
                  </a>
                  <nav aria-label="Main">
                    <ul className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
                      {NAV_ITEMS.map((item) => (
                        <li key={item.to}>
                          <NavLink
                            to={item.to}
                            end={item.end}
                            className={({ isActive }) =>
                              `${NAV_LINK} ${isActive ? NAV_LINK_ACTIVE : NAV_LINK_IDLE}`
                            }
                          >
                            {item.label}
                          </NavLink>
                        </li>
                      ))}
                    </ul>
                  </nav>
                </div>
              </header>
              <main
                id="main"
                tabIndex={-1}
                className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-6 px-6 py-16 focus:outline-none"
              >
                <RoutedContent />
              </main>
              <footer className="border-t border-slate-200">
                <p className="mx-auto w-full max-w-2xl px-6 py-4 text-sm text-slate-600">
                  CleanSheet
                </p>
              </footer>
            </div>
          </CleaningSessionProvider>
        </ImportSessionProvider>
      </ComputeEngineProvider>
    </RecipeStoreProvider>
  )
}
