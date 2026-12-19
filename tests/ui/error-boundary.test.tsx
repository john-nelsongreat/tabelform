// @vitest-environment jsdom

import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { App } from '../../src/ui/App'
import { ErrorScreen } from '../../src/ui/ErrorScreen'

const crashFlags = vi.hoisted(() => ({
  importPage: { active: false },
  cleanPage: { active: false },
}))

vi.mock('../../src/ui/ImportPage', () => ({
  ImportPage: () => {
    if (crashFlags.importPage.active) throw new Error('boom: import crash')
    return null
  },
}))

vi.mock('../../src/ui/CleanPage', () => ({
  CleanPage: () => {
    if (crashFlags.cleanPage.active) throw new Error('boom: clean crash')
    return null
  },
}))

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
}

function errorHeading() {
  return screen.getByRole('heading', { level: 1, name: 'Something went wrong' })
}

describe('top-level error boundary', () => {
  afterEach(() => {
    crashFlags.importPage.active = false
    crashFlags.cleanPage.active = false
  })

  it('catches a route crash, keeps the app shell and shows the friendly error screen', () => {
    crashFlags.importPage.active = true
    renderAt('/import?unified=1')

    expect(errorHeading()).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)

    // The skip link, header, navigation and footer stay outside the boundary.
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toBeInTheDocument()
    expect(screen.getByRole('banner')).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
    expect(screen.getByRole('contentinfo')).toBeInTheDocument()

    expect(screen.getByText(/Tabelform could not show this page/)).toBeInTheDocument()
    expect(screen.getByText(/never left this device/)).toBeInTheDocument()

    expect(screen.getByRole('button', { name: 'Reload the page' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to Home' })).toBeInTheDocument()

    const details = screen.getByText('Technical details').closest('details')
    expect(details).not.toBeNull()
    expect(details).not.toHaveAttribute('open')
    expect(screen.getByText('boom: import crash')).toBeInTheDocument()

    expect(document.title).toBe('Error - Tabelform')
    expect(errorHeading()).toHaveFocus()
  })

  it('moves focus to the heading and sets the error title when a route change crashes', async () => {
    crashFlags.cleanPage.active = true
    renderAt('/')

    await act(async () => {
      fireEvent.click(screen.getByRole('link', { name: 'Cleaning' }))
    })

    expect(errorHeading()).toBeInTheDocument()
    expect(document.title).toBe('Error - Tabelform')
    expect(errorHeading()).toHaveFocus()
  })

  it('resets when the route changes away from the crashed page', async () => {
    crashFlags.importPage.active = true
    renderAt('/import?unified=1')
    expect(errorHeading()).toBeInTheDocument()

    await act(async () => {
      fireEvent.click(screen.getByRole('link', { name: 'Recipes' }))
    })

    expect(screen.getByRole('heading', { level: 1, name: 'Recipes' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Something went wrong' })).toBeNull()
    expect(document.title).toBe('Recipes - Tabelform')
  })

  it('links back to Home from the error screen', async () => {
    crashFlags.importPage.active = true
    renderAt('/import?unified=1')

    await act(async () => {
      fireEvent.click(screen.getByRole('link', { name: 'Go to Home' }))
    })

    expect(screen.getByRole('heading', { level: 1, name: 'Tabelform' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Something went wrong' })).toBeNull()
    expect(document.title).toBe('Tabelform')
  })

  it('reloads the page from the error screen', () => {
    const reload = vi.fn()
    render(
      <MemoryRouter>
        <ErrorScreen error={new Error('boom: details')} onReload={reload} />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Reload the page' }))
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
