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
  it('renders the CleanSheet heading and an honest status on the home route', () => {
    renderAt('/')

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('CleanSheet')
    expect(
      screen.getByText(
        'In development — CSV import and cleaning (trim, empty rows, duplicates, missing values) work; recipes and export are not built yet.',
      ),
    ).toBeInTheDocument()
  })

  it('renders not found for an unknown route', () => {
    renderAt('/does-not-exist')

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Page not found')
    expect(screen.queryByText(/in development/i)).not.toBeInTheDocument()
  })
})
