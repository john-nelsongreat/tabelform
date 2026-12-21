import { useEffect, useRef, useState, type RefObject } from 'react'
import {
  BookOpen,
  FolderOpen,
  GitCompareArrows,
  House,
  ListChecks,
  Menu,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  Table2,
  X,
  type LucideIcon,
} from 'lucide-react'
import { Link, NavLink, Navigate, Route, Routes, useLocation, useSearchParams } from 'react-router-dom'

import { AppendPage } from './AppendPage'
import { CleanPage } from './CleanPage'
import { ComparePage } from './ComparePage'
import { CleaningSessionProvider } from './cleaning-session'
import { ComputeEngineProvider } from './compute/ComputeEngineProvider'
import { ErrorBoundary } from './ErrorBoundary'
import { ExcelImportPage } from './ExcelImportPage'
import { ExcelEngineProvider } from './excel/ExcelEngineProvider'
import { ExcelSessionProvider } from './excel/excel-session'
import { Home } from './Home'
import { JoinPage } from './JoinPage'
import { MergePage } from './MergePage'
import { BatchReplayPage } from './replay/BatchReplayPage'
import { ImportPage } from './ImportPage'
import { ImportSessionProvider } from './import-session'
import { NotFound } from './NotFound'
import { ProjectsPage } from './ProjectsPage'
import { ProjectOverviewPage } from './ProjectOverviewPage'
import { ProjectStoreProvider } from './projects/ProjectStoreProvider'
import { RecipesPage } from './RecipesPage'
import { RecipeStoreProvider } from './recipes/RecipeStoreProvider'
import { ReplayPage } from './replay/ReplayPage'
import { FOCUS_RING } from './styles'
import { ThemeProvider } from './theme/ThemeProvider'
import { useTheme } from './theme/useTheme'

const ERROR_TITLE = 'Error - Tabelform'

const DOCUMENTATION_URL = 'https://github.com/john-nelsongreat/tabelform#readme'

const ROUTE_TITLES: Record<string, string> = {
  '/': 'Tabelform',
  '/import': 'Import - Tabelform',
  '/excel': 'Import Excel - Tabelform',
  '/clean': 'Cleaning - Tabelform',
  '/append': 'Append datasets - Tabelform',
  '/join': 'Join datasets - Tabelform',
  '/merge': 'Merge datasets - Tabelform',
  '/compare': 'Compare datasets - Tabelform',
  '/recipes': 'Recipes - Tabelform',
  '/projects': 'Projects - Tabelform',
}

function routeTitle(pathname: string): string {
  if (pathname.startsWith('/replay/')) return 'Replay - Tabelform'
  if (pathname.startsWith('/batch-replay/')) return 'Batch replay - Tabelform'
  if (pathname.startsWith('/projects/')) return 'Project - Tabelform'
  return ROUTE_TITLES[pathname] ?? 'Not found - Tabelform'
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

const NAV_LINK_BASE = `flex min-h-9 items-center gap-3 rounded-md px-3 text-sm no-underline ${FOCUS_RING}`
const NAV_LINK_ACTIVE = 'bg-brand-soft font-semibold text-ink'
const NAV_LINK_IDLE = 'text-ink-muted hover:bg-surface-muted hover:text-ink'

const NAV_ITEMS: { to: string; label: string; icon: LucideIcon; end: boolean }[] = [
  { to: '/', label: 'Home', icon: House, end: true },
  { to: '/clean', label: 'Cleaning', icon: Sparkles, end: false },
  { to: '/compare', label: 'Compare', icon: GitCompareArrows, end: false },
  { to: '/recipes', label: 'Recipes', icon: ListChecks, end: false },
  { to: '/projects', label: 'Projects', icon: FolderOpen, end: false },
]

function CsvImportRoute() {
  const [params] = useSearchParams()
  return params.get('unified') === '1' || (params.has('projectId') && params.has('reopenedDataset'))
    ? <ImportPage />
    : <Navigate to="/clean" replace />
}

function ExcelImportRoute() {
  const [params] = useSearchParams()
  const projectRestore = params.has('projectId') && params.has('workbookId')
  return params.get('unified') === '1' || projectRestore
    ? (
      <ExcelEngineProvider>
        <ExcelSessionProvider>
          <ExcelImportPage />
        </ExcelSessionProvider>
      </ExcelEngineProvider>
    )
    : <Navigate to="/clean" replace />
}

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
        <Route path="/import" element={<CsvImportRoute />} />
        <Route path="/excel" element={<ExcelImportRoute />} />
        <Route path="/clean" element={<CleanPage />} />
        <Route path="/append" element={<AppendPage />} />
        <Route path="/join" element={<JoinPage />} />
        <Route path="/merge" element={<MergePage />} />
        <Route path="/compare" element={<ComparePage />} />
        <Route path="/recipes" element={<RecipesPage />} />
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="/projects/:projectId" element={<ProjectOverviewPage />} />
        <Route path="/replay/:recipeId" element={<ReplayPage />} />
        <Route path="/batch-replay/:recipeId" element={<BatchReplayPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </ErrorBoundary>
  )
}

function ThemeToggle() {
  const { theme, toggleTheme } = useTheme()
  const dark = theme === 'dark'
  const label = dark ? 'Switch to light theme' : 'Switch to dark theme'
  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
      className={`flex min-h-9 min-w-9 items-center justify-center rounded-md text-ink-muted hover:bg-surface-muted hover:text-ink ${FOCUS_RING}`}
    >
      {dark ? <Sun aria-hidden className="h-4 w-4" /> : <Moon aria-hidden className="h-4 w-4" />}
    </button>
  )
}

function Sidebar({
  id,
  open,
  onClose,
  navRef,
}: {
  id: string
  open: boolean
  onClose: () => void
  navRef: RefObject<HTMLElement | null>
}) {
  return (
    <nav
      id={id}
      ref={navRef}
      aria-label="Main"
      className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col gap-1 overflow-y-auto border-r border-line bg-surface p-3 transition-[transform,box-shadow] nav:static nav:z-auto nav:w-16 nav:translate-x-0 nav:p-2 wide:w-56 wide:p-4 ${
        open ? 'visible translate-x-0 shadow-xl' : 'invisible -translate-x-full shadow-none nav:visible'
      }`}
    >
      <div className="mb-1 flex items-center justify-between nav:hidden">
        <span className="px-3 text-xs font-semibold uppercase tracking-wide text-ink-muted">
          Navigation
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close navigation"
          className={`flex min-h-9 min-w-9 items-center justify-center rounded-md text-ink-muted hover:bg-surface-muted hover:text-ink ${FOCUS_RING}`}
        >
          <X aria-hidden className="h-4 w-4" />
        </button>
      </div>
      <ul className="flex flex-col gap-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon
          return (
            <li key={item.to}>
              <NavLink
                to={item.to}
                end={item.end}
                title={item.label}
                onClick={onClose}
                className={({ isActive }) =>
                  `${NAV_LINK_BASE} ${isActive ? NAV_LINK_ACTIVE : NAV_LINK_IDLE}`
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      aria-hidden
                      className={`h-4 w-4 shrink-0 ${isActive ? 'text-brand' : ''}`}
                    />
                    <span className="nav:sr-only wide:not-sr-only">{item.label}</span>
                  </>
                )}
              </NavLink>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

function AppShell() {
  const [navOpen, setNavOpen] = useState(false)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const navRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!navOpen) return
    // The sidebar changes from visibility:hidden to visible in this commit. Wait one
    // frame so the first link can actually receive focus; focusing during the same
    // commit leaves focus on the menu trigger even though the panel is open.
    const frame = requestAnimationFrame(() => {
      navRef.current?.querySelector<HTMLAnchorElement>('a')?.focus()
    })
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setNavOpen(false)
      menuButtonRef.current?.focus()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [navOpen])

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <RouteMeta />
      <header className="sticky top-0 z-30 flex h-15 shrink-0 items-center gap-2 border-b border-line bg-surface px-3 wide:gap-3 wide:px-5">
        <a
          href="#main"
          className={`tap-target fixed left-3 top-3 z-50 -translate-y-24 rounded-md bg-brand px-3 py-2 text-sm font-medium text-on-brand focus:translate-y-0 ${FOCUS_RING}`}
        >
          Skip to main content
        </a>
        <button
          ref={menuButtonRef}
          type="button"
          onClick={() => setNavOpen((value) => !value)}
          aria-expanded={navOpen}
          aria-controls="main-nav"
          aria-label="Open navigation"
          className={`flex min-h-9 min-w-9 items-center justify-center rounded-md text-ink-muted hover:bg-surface-muted hover:text-ink nav:hidden ${FOCUS_RING}`}
        >
          <Menu aria-hidden className="h-4.5 w-4.5" />
        </button>
        <Link
          to="/"
          className={`tap-target flex items-center gap-2 rounded-md px-1 py-1 text-ink ${FOCUS_RING}`}
        >
          <Table2 aria-hidden className="h-5 w-5 text-brand" />
          <span className="text-base font-semibold tracking-tight">Tabelform</span>
        </Link>
        <div className="ml-auto flex items-center gap-1 wide:gap-2">
          <span className="flex items-center gap-1.5 text-xs text-ink-muted">
            <ShieldCheck aria-hidden className="h-4 w-4 shrink-0 text-brand" />
            <span className="hidden nav:inline">Runs locally in this browser</span>
            <span className="nav:hidden">Local</span>
          </span>
          <a
            href={DOCUMENTATION_URL}
            target="_blank"
            rel="noreferrer"
            className={`tap-target flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface-muted hover:text-ink ${FOCUS_RING}`}
          >
            <BookOpen aria-hidden className="h-4 w-4 shrink-0" />
            <span className="hidden wide:inline">Documentation</span>
            <span className="sr-only wide:hidden">Documentation (opens in a new tab)</span>
          </a>
          <ThemeToggle />
        </div>
      </header>
      <div className="flex flex-1 flex-col nav:flex-row">
        {navOpen && (
          <div
            aria-hidden="true"
            onClick={() => setNavOpen(false)}
            className="fixed inset-0 z-30 bg-black/40 nav:hidden"
          />
        )}
        <Sidebar id="main-nav" open={navOpen} onClose={() => setNavOpen(false)} navRef={navRef} />
        <div className="flex min-w-0 flex-1 flex-col">
          <main
            id="main"
            tabIndex={-1}
            className="min-w-0 flex-1 px-5 py-8 focus:outline-none wide:px-6"
          >
            <RoutedContent />
          </main>
          <footer className="border-t border-line px-5 py-4 text-sm text-ink-muted wide:px-6">
            Tabelform
          </footer>
        </div>
      </div>
    </div>
  )
}

export function App() {
  return (
    <ThemeProvider>
      <RecipeStoreProvider>
        <ProjectStoreProvider>
          <ComputeEngineProvider>
          <ImportSessionProvider>
            <CleaningSessionProvider>
              <AppShell />
            </CleaningSessionProvider>
          </ImportSessionProvider>
          </ComputeEngineProvider>
        </ProjectStoreProvider>
      </RecipeStoreProvider>
    </ThemeProvider>
  )
}
