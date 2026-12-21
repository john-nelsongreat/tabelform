// @vitest-environment jsdom

import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { App } from '../../src/ui/App'
import { THEME_STORAGE_KEY } from '../../src/ui/theme/useTheme'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function renderApp(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  delete document.documentElement.dataset.theme
})

describe('application shell navigation', () => {
  it('exposes exactly one navigation landmark and the five retained workspace links', () => {
    renderApp()

    const navigation = screen.getAllByRole('navigation')
    expect(navigation).toHaveLength(1)
    const main = screen.getByRole('navigation', { name: 'Main' })

    expect(within(main).getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/')
    expect(within(main).getByRole('link', { name: 'Cleaning' })).toHaveAttribute('href', '/clean')
    expect(within(main).getByRole('link', { name: 'Compare' })).toHaveAttribute('href', '/compare')
    expect(within(main).getByRole('link', { name: 'Recipes' })).toHaveAttribute('href', '/recipes')
    expect(within(main).getByRole('link', { name: 'Projects' })).toHaveAttribute('href', '/projects')
    expect(within(main).getAllByRole('link')).toHaveLength(5)
  })

  it('provides one Import action in the Cleaning workspace', () => {
    renderApp('/clean')
    expect(screen.getByRole('button', { name: 'Import' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Append datasets' })).toHaveAttribute('href', '/append')
    expect(screen.getByRole('link', { name: 'Join datasets' })).toHaveAttribute('href', '/join')
    expect(screen.getByRole('link', { name: 'Merge datasets' })).toHaveAttribute('href', '/merge')
    expect(screen.queryByRole('link', { name: 'Import CSV' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Import Excel' })).not.toBeInTheDocument()
  })

  it('routes the relational join workspace from its dedicated path', () => {
    renderApp('/join')
    expect(screen.getByRole('heading', { level: 1, name: 'Relational joins' })).toBeInTheDocument()
    expect(document.title).toBe('Join datasets - Tabelform')
  })

  it('routes batch replay from its recipe-specific path', () => {
    renderApp('/batch-replay/recipe-missing-01')
    expect(screen.getByRole('heading', { level: 1, name: 'Batch recipe processing' })).toBeInTheDocument()
    expect(document.title).toBe('Batch replay - Tabelform')
  })

  it('routes the merge workspace from its dedicated path', () => {
    renderApp('/merge')
    expect(screen.getByRole('heading', { level: 1, name: 'Merge datasets' })).toBeInTheDocument()
    expect(document.title).toBe('Merge datasets - Tabelform')
  })

  it.each(['/import', '/excel', '/import?projectId=legacy', '/excel?projectId=legacy'])('redirects legacy route %s to the unified Cleaning entry', async (path) => {
    renderApp(path)
    expect(await screen.findByRole('heading', { level: 1, name: 'Cleaning workspace' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Import' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Import a CSV' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Preview an Excel worksheet' })).not.toBeInTheDocument()
  })

  it('keeps the skip link as the first focusable element and points it at the main content', () => {
    const { container } = renderApp()

    const first = container.querySelector<HTMLElement>(FOCUSABLE)
    expect(first).not.toBeNull()
    expect(first?.textContent).toBe('Skip to main content')
    expect(first?.getAttribute('href')).toBe('#main')
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main')
  })

  it('offers a collapsed, keyboard-operable navigation drawer control and a theme control', () => {
    renderApp()

    const menuButton = screen.getByRole('button', { name: 'Open navigation' })
    expect(menuButton).toHaveAttribute('aria-expanded', 'false')
    expect(menuButton).toHaveAttribute('aria-controls', 'main-nav')
    expect(screen.getByRole('navigation', { name: 'Main' })).toHaveAttribute('id', 'main-nav')

    expect(screen.getByRole('button', { name: 'Switch to dark theme' })).toBeInTheDocument()
  })

  it('renders exactly one h1 per route with the shell in place', () => {
    for (const path of ['/', '/import', '/excel', '/clean', '/append', '/compare', '/recipes', '/replay/missing', '/batch-replay/recipe-missing-01', '/no-such-page']) {
      const { container, unmount } = renderApp(path)
      expect(container.querySelectorAll('h1')).toHaveLength(1)
      unmount()
    }
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
  })
})
