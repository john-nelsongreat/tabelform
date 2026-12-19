// @vitest-environment jsdom

import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import { App } from '../src/ui/App'

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
}

describe('app shell', () => {
  it('renders the Tabelform heading and an honest status on the home route', () => {
    renderAt('/')

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Tabelform')
    expect(
      screen.getByText(
        'CSV import, cleaning, recipes and export all work. Everything runs in your browser — your files are never uploaded.',
      ),
    ).toBeInTheDocument()
  })

  it('keeps only the four primary destinations after import consolidation', () => {
    renderAt('/')
    const navigation = screen.getByRole('navigation', { name: 'Main' })
    expect(navigation.querySelector('a[href="/"]')).toHaveTextContent('Home')
    expect(navigation.querySelector('a[href="/clean"]')).toHaveTextContent('Cleaning')
    expect(navigation.querySelector('a[href="/recipes"]')).toHaveTextContent('Recipes')
    expect(navigation.querySelector('a[href="/projects"]')).toHaveTextContent('Projects')
    expect(screen.queryByRole('link', { name: 'Import CSV' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Import Excel' })).not.toBeInTheDocument()
  })

  it('renders not found for an unknown route', () => {
    renderAt('/does-not-exist')

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Page not found')
    expect(screen.queryByText(/in development/i)).not.toBeInTheDocument()
  })
})
