// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { App } from '../../src/ui/App'
import { CleanPage } from '../../src/ui/CleanPage'
import { CleaningSessionProvider } from '../../src/ui/cleaning-session'
import { useCleaningSession, type CleaningSessionValue } from '../../src/ui/cleaning-session-context'
import { ImportSessionProvider } from '../../src/ui/import-session'
import { useImportSession, type ImportSessionValue } from '../../src/ui/import-session-context'
import { ThemeProvider } from '../../src/ui/theme/ThemeProvider'
import { THEME_STORAGE_KEY, useTheme, type ThemeContextValue } from '../../src/ui/theme/useTheme'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

beforeEach(() => {
  window.localStorage.clear()
  delete document.documentElement.dataset.theme
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  delete document.documentElement.dataset.theme
})

function renderApp() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <App />
    </MemoryRouter>,
  )
}

describe('theme system', () => {
  it('starts light, switches the document theme and persists the choice', () => {
    renderApp()

    expect(document.documentElement.dataset.theme).toBe('light')
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')

    fireEvent.click(screen.getByRole('button', { name: 'Switch to dark theme' }))

    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(screen.getByRole('button', { name: 'Switch to light theme' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Switch to light theme' }))

    expect(document.documentElement.dataset.theme).toBe('light')
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
  })

  it('restores the stored theme on load', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark')

    renderApp()

    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(screen.getByRole('button', { name: 'Switch to light theme' })).toBeInTheDocument()
  })

  it('falls back to light when the stored value is not a theme', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'sepia')

    renderApp()

    expect(document.documentElement.dataset.theme).toBe('light')
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
  })

  it('only ever writes its own storage key', () => {
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Switch to dark theme' }))

    const keys = Array.from({ length: window.localStorage.length }, (_, index) =>
      window.localStorage.key(index),
    )
    expect(keys).toEqual([THEME_STORAGE_KEY])
  })

  it('keeps the imported dataset and the step list when the theme changes mid-session', async () => {
    let importSession: ImportSessionValue | undefined
    let cleaningSession: CleaningSessionValue | undefined
    let theme: ThemeContextValue | undefined

    function Probe() {
      importSession = useImportSession()
      cleaningSession = useCleaningSession()
      theme = useTheme()
      return null
    }

    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={['/clean']}>
          <ImportSessionProvider>
            <CleaningSessionProvider>
              <Routes>
                <Route path="/clean" element={<CleanPage />} />
              </Routes>
              <Probe />
            </CleaningSessionProvider>
          </ImportSessionProvider>
        </MemoryRouter>
      </ThemeProvider>,
    )

    const currentImport = (): ImportSessionValue => {
      if (importSession === undefined) throw new Error('the import probe never rendered')
      return importSession
    }
    const currentCleaning = (): CleaningSessionValue => {
      if (cleaningSession === undefined) throw new Error('the cleaning probe never rendered')
      return cleaningSession
    }
    const currentTheme = (): ThemeContextValue => {
      if (theme === undefined) throw new Error('the theme probe never rendered')
      return theme
    }

    act(() => {
      currentImport().openFile('people.csv', encode('id,name\n1, Ana \n2,Grace\n'))
    })
    await waitFor(() => {
      if (currentImport().result === null || currentImport().isReading) {
        throw new Error('import still running')
      }
    })

    fireEvent.click(screen.getByRole('button', { name: 'Add step' }))
    await waitFor(() => {
      if (currentCleaning().result === null || currentCleaning().isApplying) {
        throw new Error('steps still applying')
      }
    })

    const resultBefore = currentImport().result
    const bytesBefore = currentImport().bytes
    const dataBefore = currentCleaning().result
    const stepsBefore = currentCleaning().operations

    act(() => currentTheme().toggleTheme())

    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(currentImport().result).toBe(resultBefore)
    expect(currentImport().bytes).toBe(bytesBefore)
    expect(currentCleaning().result).toBe(dataBefore)
    expect(currentCleaning().operations).toEqual(stepsBefore)
    expect(screen.getByText('Step 1: Trim whitespace (all columns)')).toBeInTheDocument()
  })
})
