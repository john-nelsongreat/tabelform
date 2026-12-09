// @vitest-environment jsdom

import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { importCsv } from '../../src/core/import/import-csv'
import { ImportSessionProvider } from '../../src/ui/import-session'
import { useImportSession, type ImportSessionValue } from '../../src/ui/import-session-context'
import { ImportPage } from '../../src/ui/ImportPage'

vi.mock('../../src/core/import/import-csv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/core/import/import-csv')>()
  return { importCsv: vi.fn(actual.importCsv) }
})

const importCsvMock = vi.mocked(importCsv)

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

function renderPage(strict = false): () => ImportSessionValue {
  let current: ImportSessionValue | undefined

  function Probe() {
    current = useImportSession()
    return null
  }

  const page = (
    <MemoryRouter>
      <ImportSessionProvider>
        <ImportPage />
        <Probe />
      </ImportSessionProvider>
    </MemoryRouter>
  )
  render(strict ? <StrictMode>{page}</StrictMode> : page)

  return () => {
    if (current === undefined) throw new Error('probe never rendered')
    return current
  }
}

async function chooseFile(fileName: string, text: string): Promise<void> {
  const input = screen.getByLabelText('Choose a CSV file')
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File([encode(text).slice()], fileName)] } })
  })
}

async function runPendingImport(): Promise<void> {
  await act(async () => {
    vi.runOnlyPendingTimers()
  })
}

function headerCells(): string[] {
  return screen
    .getAllByRole('columnheader')
    .map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim())
}

beforeEach(() => {
  importCsvMock.mockClear()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('reading state', () => {
  it('shows the reading status before the result and removes it afterwards', async () => {
    renderPage()

    const progress = screen.getByRole('status', { name: 'Import progress status' })
    expect(progress.textContent).toBe('')
    expect(progress.className).toContain('sr-only')

    await chooseFile('staff.csv', 'id,name\n1,Ada\n')

    const reading = screen.getByText('Reading and parsing staff.csv…')
    expect(reading.closest('[role="status"]')).toBe(progress)
    expect(screen.getByRole('status', { name: 'Import progress status' })).toBe(progress)
    expect(progress).toHaveTextContent('Reading and parsing staff.csv…')
    expect(screen.getByRole('region', { name: 'Import summary' })).not.toHaveAttribute('role', 'status')
    expect(screen.queryByRole('table')).toBeNull()
    expect(importCsvMock).not.toHaveBeenCalled()

    await runPendingImport()

    expect(screen.queryByText('Reading and parsing staff.csv…')).toBeNull()
    expect(screen.getByRole('status', { name: 'Import progress status' })).toBe(progress)
    expect(progress.textContent).toBe('')
    expect(progress.className).toContain('sr-only')
    expect(screen.getByRole('table')).toHaveTextContent('Ada')
    expect(importCsvMock).toHaveBeenCalledTimes(1)
  })

  it('does not present the previous result while a settings change is processed', async () => {
    renderPage()

    await chooseFile('staff.csv', 'id;name\n1;Ada\n')
    await runPendingImport()
    expect(headerCells()).toEqual(['id', 'name'])

    act(() => {
      fireEvent.change(screen.getByLabelText('Delimiter'), { target: { value: ',' } })
    })

    expect(screen.getByText('Reading and parsing staff.csv…')).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByText('Showing 1 of 1 rows')).toBeNull()

    await runPendingImport()

    expect(screen.queryByText('Reading and parsing staff.csv…')).toBeNull()
    expect(headerCells()).toEqual(['id;name'])
  })

  it('lets a second settings change supersede the first pending import', async () => {
    renderPage()

    await chooseFile('staff.csv', 'id;name\n1;Ada\n')

    act(() => {
      fireEvent.change(screen.getByLabelText('Delimiter'), { target: { value: ',' } })
    })
    act(() => {
      fireEvent.change(screen.getByLabelText('Delimiter'), { target: { value: ';' } })
    })

    expect(screen.getByText('Reading and parsing staff.csv…')).toBeInTheDocument()

    await runPendingImport()

    expect(importCsvMock).toHaveBeenCalledTimes(1)
    expect(headerCells()).toEqual(['id', 'name'])
    expect(screen.queryByText('Reading and parsing staff.csv…')).toBeNull()
  })
})

describe('import invocation count', () => {
  it('calls importCsv once per upload and once per settings change', async () => {
    renderPage()

    await chooseFile('staff.csv', 'id,name\n1,Ada\n')
    await runPendingImport()
    expect(importCsvMock).toHaveBeenCalledTimes(1)

    act(() => {
      fireEvent.change(screen.getByLabelText('Delimiter'), { target: { value: ',' } })
    })
    await runPendingImport()
    expect(importCsvMock).toHaveBeenCalledTimes(2)

    act(() => {
      fireEvent.change(screen.getByLabelText('Encoding'), { target: { value: 'windows-1252' } })
    })
    await runPendingImport()
    expect(importCsvMock).toHaveBeenCalledTimes(3)

    act(() => {
      fireEvent.change(screen.getByLabelText('Header row'), { target: { value: '2' } })
    })
    await runPendingImport()
    expect(importCsvMock).toHaveBeenCalledTimes(4)
  })

  it('calls importCsv once per upload under StrictMode, as the app uses it', async () => {
    const session = renderPage(true)

    await chooseFile('staff.csv', 'id,name\n1,Ada\n')
    await runPendingImport()

    expect(importCsvMock).toHaveBeenCalledTimes(1)
    expect(session().result).not.toBeNull()
  })
})
