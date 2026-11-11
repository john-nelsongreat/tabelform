// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import { App } from '../../src/ui/App'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

const ROUTES = ['/', '/import', '/clean', '/recipes', '/replay/missing', '/no-such-page']

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
}

describe('app accessibility shell', () => {
  it('puts a skip link to the main landmark first in the tab order', () => {
    const { container } = renderAt('/')

    const skip = screen.getByRole('link', { name: 'Skip to main content' })
    expect(skip.getAttribute('href')).toBe('#main')
    expect(container.querySelector(FOCUSABLE)).toBe(skip)
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main')
  })

  it('provides banner, navigation, main and contentinfo landmarks on every route', () => {
    for (const path of ROUTES) {
      const { unmount } = renderAt(path)
      expect(screen.getByRole('banner')).toBeInTheDocument()
      expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
      expect(screen.getByRole('main')).toBeInTheDocument()
      expect(screen.getByRole('contentinfo')).toBeInTheDocument()
      unmount()
    }
  })

  it('renders exactly one level-one heading per route', () => {
    for (const path of ROUTES) {
      const { unmount } = renderAt(path)
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
      unmount()
    }
  })

  it.each([
    ['/', 'CleanSheet'],
    ['/import', 'Import - CleanSheet'],
    ['/clean', 'Cleaning - CleanSheet'],
    ['/recipes', 'Recipes - CleanSheet'],
    ['/replay/missing', 'Replay - CleanSheet'],
    ['/no-such-page', 'Not found - CleanSheet'],
  ])('sets the document title for %s', (path, title) => {
    const { unmount } = renderAt(path)

    expect(document.title).toBe(title)
    unmount()
  })

  it('moves focus to the new heading after a route change but not on first load', async () => {
    renderAt('/')
    expect(document.activeElement).toBe(document.body)

    fireEvent.click(screen.getByRole('link', { name: 'Import a CSV' }))
    const importHeading = await screen.findByRole('heading', { level: 1, name: 'Import a CSV' })
    expect(importHeading).toHaveAttribute('tabindex', '-1')
    expect(importHeading).toHaveFocus()

    fireEvent.click(screen.getByRole('link', { name: 'Recipes' }))
    const recipesHeading = await screen.findByRole('heading', { level: 1, name: 'Recipes' })
    expect(recipesHeading).toHaveFocus()
  })
})
