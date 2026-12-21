// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CleanPage } from '../../src/ui/CleanPage'
import { CleaningSessionProvider } from '../../src/ui/cleaning-session'
import { useCleaningSession, type CleaningSessionValue } from '../../src/ui/cleaning-session-context'
import { ImportPage } from '../../src/ui/ImportPage'
import { ImportSessionProvider } from '../../src/ui/import-session'
import { useImportSession, type ImportSessionValue } from '../../src/ui/import-session-context'

vi.mock('../../src/ui/clean/UnifiedImportEntry', () => ({
  UnifiedImportEntry: () => <button type="button">Import</button>,
}))

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

// Codepoints keep invisible characters out of this file.
const TAB = String.fromCharCode(9)
const MIDDLE_DOT = String.fromCharCode(0xb7)
const RIGHT_ARROW = String.fromCharCode(0x2192)
const CLEARED_NOTICE = 'Steps were cleared because the imported data changed.'
const PREVIEW_OUT_OF_DATE = 'Preview is out of date — preview again'

function setup(initialPath = '/clean') {
  let importSession: ImportSessionValue | undefined
  let cleaningSession: CleaningSessionValue | undefined

  function Probe() {
    importSession = useImportSession()
    cleaningSession = useCleaningSession()
    return null
  }

  render(
    <MemoryRouter initialEntries={[initialPath]}>
      <ImportSessionProvider>
        <CleaningSessionProvider>
          <Routes>
            <Route path="/clean" element={<CleanPage />} />
            <Route path="/import" element={<ImportPage />} />
          </Routes>
          <Probe />
        </CleaningSessionProvider>
      </ImportSessionProvider>
    </MemoryRouter>,
  )

  const imported = (): ImportSessionValue => {
    if (importSession === undefined) throw new Error('probe never rendered')
    return importSession
  }
  const cleaning = (): CleaningSessionValue => {
    if (cleaningSession === undefined) throw new Error('probe never rendered')
    return cleaningSession
  }

  async function openCsv(text: string, fileName = 'sample.csv'): Promise<void> {
    act(() => {
      imported().openFile(fileName, encode(text))
    })
    await waitFor(
      () => {
        if (imported().result === null || imported().isReading) throw new Error('import still running')
      },
    )
  }

  async function waitForApply(): Promise<void> {
    await waitFor(
      () => {
        if (cleaning().result === null || cleaning().isApplying) throw new Error('steps still applying')
      },
    )
  }

  return {
    importSession: imported,
    cleaning,
    openCsv,
    waitForApply,
    async addTrimStep(): Promise<void> {
      fireEvent.click(screen.getByRole('button', { name: 'Add step' }))
      await waitForApply()
    },
  }
}

function tableRegion(name: 'Imported data rows' | 'Cleaned data rows'): HTMLElement {
  return screen.getByRole('region', { name })
}

function bodyRows(region: HTMLElement): Element[] {
  return Array.from(region.querySelectorAll('tbody tr'))
}

afterEach(() => {
  cleanup()
})

describe('cleaning workspace empty state', () => {
  it('explains that no data is imported and exposes the unified Import action', () => {
    const harness = setup()

    expect(screen.getByRole('heading', { level: 1, name: 'Cleaning workspace' })).toBeInTheDocument()
    expect(screen.getByText(/No data is imported yet/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Import' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Import a CSV file' })).toBeNull()
    expect(screen.queryByLabelText('Operation')).toBeNull()
    expect(harness.cleaning().operations).toEqual([])
  })

  it('explains the empty state using only the actions that exist on the page', () => {
    setup()

    const explanation = screen.getByText(/This screen works on the dataset loaded/)
    expect(explanation.textContent).toMatch(/CSV or Excel/i)
    expect(explanation.textContent).toMatch(/saved recipe/i)
    expect(explanation.textContent).not.toMatch(/coming soon/i)

    const links = screen.getAllByRole('link')
    expect(links).toHaveLength(4)
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/append', '/join', '/merge', '/recipes'])
    expect(screen.getByRole('link', { name: 'Append datasets' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Join datasets' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Merge datasets' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Saved recipes' })).toBeInTheDocument()
  })

  it('shows a reading status and then explains a failed import', async () => {
    const harness = setup()

    act(() => {
      harness.importSession().openFile('broken.csv', encode('id,name\n1,"oops'))
    })
    expect(screen.getByRole('status', { name: 'File reading status' })).toHaveTextContent(
      'Reading the file…',
    )

    await waitFor(() => {
      if (harness.importSession().result === null) throw new Error('import still running')
    })

    expect(screen.queryByText('Reading the file…')).toBeNull()
    expect(screen.getByText(/The last import failed/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Import' })).toBeInTheDocument()
  })

  it('keeps one status region that survives the read returning to idle', async () => {
    const harness = setup()

    const idle = screen.getByRole('status', { name: 'File reading status' })
    expect(idle.textContent).toBe('')
    expect(idle.className).toContain('sr-only')

    act(() => {
      harness.importSession().openFile('broken.csv', encode('id,name\n1,"oops'))
    })
    // CleanPage keys the workspace by importRevision, so this openFile remounts the subtree;
    // the claim below is about the single region inside the new mount, not the old node.
    expect(screen.getAllByRole('status', { name: 'File reading status' })).toHaveLength(1)
    const reading = screen.getByRole('status', { name: 'File reading status' })
    expect(reading).toHaveTextContent('Reading the file…')

    await waitFor(() => {
      if (harness.importSession().result === null) throw new Error('import still running')
    })

    expect(screen.getAllByRole('status', { name: 'File reading status' })).toHaveLength(1)
    expect(screen.getByRole('status', { name: 'File reading status' })).toBe(reading)
    expect(reading.textContent).toBe('')
    expect(reading.className).toContain('sr-only')
  })

  it('hides an idle status region from layout but not from the accessibility tree', () => {
    const harness = setup()

    const region = screen.getByRole('status', { name: 'File reading status' })
    expect(region.getAttribute('role')).toBe('status')
    expect(region.className).toContain('sr-only')
    expect(region.hasAttribute('hidden')).toBe(false)
    expect(region.getAttribute('style')).toBeNull()

    act(() => {
      harness.importSession().openFile('broken.csv', encode('id,name\n1,"oops'))
    })
    expect(screen.getAllByRole('status', { name: 'File reading status' })).toHaveLength(1)
    expect(screen.getByRole('status', { name: 'File reading status' }).className).toContain('text-ink')
    expect(
      screen.getByRole('status', { name: 'File reading status' }).className,
    ).not.toContain('sr-only')
  })

  it('mounts the applied-recipe and cleared-session status regions at rest', () => {
    setup()

    const applied = screen.getByRole('status', { name: 'Applied recipe notice' })
    expect(applied.textContent).toBe('')
    expect(applied.className).toContain('sr-only')

    const cleared = screen.getByRole('status', { name: 'Session cleared notice' })
    expect(cleared.textContent).toBe('')
    expect(cleared.className).toContain('sr-only')
  })
})

describe('applied recipe notice', () => {
  it('keeps the region mounted when replay state supplies its text', () => {
    function ShowNotice() {
      const navigate = useNavigate()
      return (
        <button
          type="button"
          onClick={() =>
            navigate('/clean', {
              state: { replayNotice: { recipeName: 'Trim recipe', fileName: 'trim.csv' } },
            })
          }
        >
          Show notice
        </button>
      )
    }

    render(
      <MemoryRouter initialEntries={['/clean']}>
        <ImportSessionProvider>
          <CleaningSessionProvider>
            <Routes>
              <Route path="/clean" element={<CleanPage />} />
            </Routes>
            <ShowNotice />
          </CleaningSessionProvider>
        </ImportSessionProvider>
      </MemoryRouter>,
    )

    const region = screen.getByRole('status', { name: 'Applied recipe notice' })
    expect(region.textContent).toBe('')

    fireEvent.click(screen.getByRole('button', { name: 'Show notice' }))

    expect(screen.getByRole('status', { name: 'Applied recipe notice' })).toBe(region)
    expect(region).toHaveTextContent('Applied "Trim recipe" to trim.csv.')
  })
})

describe('cleaning workspace summary and steps', () => {
  it('shows the imported count, no steps, and the session-only note', async () => {
    const harness = setup()

    await harness.openCsv('id,name\n1,Ada\n2,Grace\n')

    expect(screen.getByText(/2 rows imported → 2 rows now/)).toBeInTheDocument()
    expect(screen.getByText(/0 steps/)).toBeInTheDocument()
    expect(screen.getByText('No steps yet.')).toBeInTheDocument()
    expect(screen.getByText(/Steps are kept only for this session/)).toBeInTheDocument()
    expect(screen.getByText(/replay it on another file from the recipes page/)).toBeInTheDocument()
  })

  it('adds a trim step and shows cleaned values with changed markers', async () => {
    const harness = setup()

    await harness.openCsv('id,name\n1, Ada \n2,Grace\n')

    fireEvent.click(screen.getByRole('button', { name: 'Add step' }))
    expect(screen.getByRole('status', { name: 'Cleaning steps status' })).toHaveTextContent(
      'Applying steps…',
    )
    expect(screen.getByText(/2 rows imported · applying steps…/)).toBeInTheDocument()
    await harness.waitForApply()

    expect(screen.getByRole('status', { name: 'Cleaning steps status' })).toHaveTextContent(
      'Added Trim whitespace (all columns) as step 1.',
    )
    expect(screen.getByText(/2 rows imported → 2 rows now; 1 step/)).toBeInTheDocument()
    expect(screen.getByText('Step 1: Trim whitespace (all columns)')).toBeInTheDocument()
    expect(screen.getByText('1 value changed · 0 rows removed · Columns affected: name')).toBeInTheDocument()

    const importedRegion = tableRegion('Imported data rows')
    expect(importedRegion.textContent).toContain(' Ada ')
    expect(importedRegion.querySelectorAll('[data-changed="true"]')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'Cleaned' }))
    expect(screen.getByRole('button', { name: 'Cleaned' }).getAttribute('aria-pressed')).toBe('true')

    const cleanedRegion = tableRegion('Cleaned data rows')
    const changedCells = cleanedRegion.querySelectorAll('[data-changed="true"]')
    expect(changedCells).toHaveLength(1)
    expect(changedCells[0]?.textContent).toContain('Ada')
    expect(changedCells[0]?.textContent).toContain('Changed')

    fireEvent.click(screen.getByRole('button', { name: 'Imported' }))
    expect(screen.queryByRole('region', { name: 'Cleaned data rows' })).toBeNull()
    expect(tableRegion('Imported data rows').textContent).toContain(' Ada ')
  })

  // The region stays mounted across the transition so the text change is what gets announced.
  it('keeps one status region mounted while steps are applied', async () => {
    const harness = setup()

    await harness.openCsv('id,name\n1, Ada \n2,Grace\n')

    const region = screen.getByRole('status', { name: 'Cleaning steps status' })
    expect(region.textContent).toBe('')

    fireEvent.click(screen.getByRole('button', { name: 'Add step' }))
    expect(screen.getByRole('status', { name: 'Cleaning steps status' })).toBe(region)
    expect(region).toHaveTextContent('Applying steps…')

    await harness.waitForApply()
    expect(screen.getByRole('status', { name: 'Cleaning steps status' })).toBe(region)
    expect(region).toHaveTextContent('Added Trim whitespace (all columns) as step 1.')
  })

  it('addresses the always-mounted status region by its accessible name', async () => {
    const harness = setup()

    await harness.openCsv('id,name\n1, Ada \n2,Grace\n')

    const region = screen.getByRole('status', { name: 'Cleaning steps status' })
    expect(region.textContent).toBe('')

    fireEvent.click(screen.getByRole('button', { name: 'Add step' }))
    expect(region).toHaveTextContent('Applying steps…')
    expect(screen.getByRole('status', { name: 'Cleaning steps status' })).toBe(region)

    await harness.waitForApply()
    expect(region).toHaveTextContent('Added Trim whitespace (all columns) as step 1.')
    expect(screen.getByRole('status', { name: 'Cleaning steps status' })).toBe(region)
  })

  it('previews a step without changing anything and then matches the applied report', async () => {
    const harness = setup()

    await harness.openCsv('id,name\n1, Ada \n2,Grace\n')

    fireEvent.click(screen.getByRole('button', { name: 'Preview effect' }))

    expect(screen.getByRole('heading', { name: 'Preview: Trim whitespace (all columns)' })).toBeInTheDocument()
    expect(screen.getByText('Rows removed: 0')).toBeInTheDocument()
    expect(screen.getByText('Values changed: 1')).toBeInTheDocument()
    expect(screen.getByText('Columns affected: name')).toBeInTheDocument()

    const example = screen.getByText(/Imported record 1 · name:/)
    expect(example.textContent).toContain(`"${MIDDLE_DOT}Ada${MIDDLE_DOT}"`)
    expect(example.textContent).toContain(`"Ada"`)
    expect(screen.getByText(/This preview does not change the working data or the step list/)).toBeInTheDocument()

    expect(screen.getByText('No steps yet.')).toBeInTheDocument()
    expect(screen.getByText(/0 steps/)).toBeInTheDocument()
    expect(harness.cleaning().operations).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('heading', { name: /Preview:/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Preview effect' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add step' }))
    await harness.waitForApply()

    expect(screen.queryByRole('heading', { name: /Preview:/ })).toBeNull()
    expect(screen.getByText('1 value changed · 0 rows removed · Columns affected: name')).toBeInTheDocument()
  })

  it('marks a preview out of date when the form changes and adds exactly the previewed configuration', async () => {
    const harness = setup()

    await harness.openCsv('id,name\n1, Ada \n2,Grace\n')

    fireEvent.click(screen.getByRole('button', { name: 'Preview effect' }))
    expect(
      screen.getByRole('heading', { name: 'Preview: Trim whitespace (all columns)' }),
    ).toBeInTheDocument()
    expect(screen.queryByText(PREVIEW_OUT_OF_DATE)).toBeNull()
    expect(screen.getByRole('button', { name: 'Add step' })).toBeEnabled()

    fireEvent.click(screen.getByLabelText('Selected columns'))
    fireEvent.click(screen.getByRole('checkbox', { name: 'name' }))

    expect(screen.getByText(PREVIEW_OUT_OF_DATE)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add step' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Preview effect' })).toBeEnabled()
    expect(harness.cleaning().operations).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'Preview effect' }))
    expect(screen.queryByText(PREVIEW_OUT_OF_DATE)).toBeNull()
    expect(
      screen.getByRole('heading', { name: 'Preview: Trim whitespace (1 selected column)' }),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Add step' }))
    await harness.waitForApply()

    expect(harness.cleaning().operations).toEqual([
      { type: 'trim', scope: { kind: 'columns', columns: [{ name: 'name', occurrence: 1 }] } },
    ])
    expect(screen.getByText('Step 1: Trim whitespace (1 selected column)')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /Preview:/ })).toBeNull()
  })

  it('previews the rows a remove-empty-rows step would remove', async () => {
    const harness = setup()

    await harness.openCsv(`id,name\n1,Ada\n , \n2,Grace\n`)

    fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'removeEmptyRows' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preview effect' }))

    expect(screen.getByRole('heading', { name: 'Preview: Remove empty rows' })).toBeInTheDocument()
    expect(screen.getByText('Rows removed: 1')).toBeInTheDocument()
    expect(screen.getByText('Values changed: 0')).toBeInTheDocument()
    expect(screen.getByText('Columns affected: none')).toBeInTheDocument()
    expect(
      screen.getByText(`Imported record 2: ${MIDDLE_DOT} | ${MIDDLE_DOT}`),
    ).toBeInTheDocument()
  })

  it('removes a step and recomputes from the imported data', async () => {
    const harness = setup()

    await harness.openCsv('id,name\n1, Ada \n2,Grace\n')
    await harness.addTrimStep()

    fireEvent.click(screen.getByRole('button', { name: 'Cleaned' }))
    expect(tableRegion('Cleaned data rows').textContent).toContain('Ada')

    fireEvent.click(screen.getByRole('button', { name: 'Remove step 1' }))

    expect(screen.getByRole('status', { name: 'Cleaning steps status' })).toHaveTextContent(
      'Removed step 1.',
    )
    expect(screen.getByText('No steps yet.')).toBeInTheDocument()
    expect(screen.getByText(/2 rows imported → 2 rows now; 0 steps/)).toBeInTheDocument()
    expect(screen.queryByText(/This preview does not change/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Cleaned' }))
    expect(tableRegion('Cleaned data rows').textContent).toContain(' Ada ')
  })

  it('removes all steps only after an explicit confirmation', async () => {
    const harness = setup()

    await harness.openCsv('id,name\n1, Ada \n2,Grace\n')
    await harness.addTrimStep()
    fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'removeEmptyRows' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add step' }))
    await harness.waitForApply()

    expect(screen.getByText('Step 2: Remove empty rows')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Remove all steps' }))
    expect(screen.getByText('Remove all 2 steps? This cannot be undone.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Keep steps' }))
    expect(screen.getByText('Step 1: Trim whitespace (all columns)')).toBeInTheDocument()
    expect(screen.queryByText(/This cannot be undone/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Remove all steps' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove all' }))

    expect(screen.getByRole('status', { name: 'Cleaning steps status' })).toHaveTextContent(
      'Removed all steps.',
    )
    expect(screen.getByText('No steps yet.')).toBeInTheDocument()
    expect(screen.getByText(/2 rows imported → 2 rows now; 0 steps/)).toBeInTheDocument()
  })

  it('reports a failed step instead of a working data set', async () => {
    const harness = setup()

    await harness.openCsv('id,name\n1,Ada\n2,Grace\n')

    act(() => {
      harness.cleaning().addStep({
        type: 'trim',
        scope: { kind: 'columns', columns: [{ name: 'missing', occurrence: 1 }] },
      })
    })

    await waitFor(() => {
      if (harness.cleaning().result === null) throw new Error('steps still applying')
    })

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('The cleaning steps could not be applied.')
    expect(alert).toHaveTextContent('Step 1: column "missing" with occurrence 1 does not exist.')
    expect(screen.getByText(/imported · steps could not be applied/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cleaned' })).toBeDisabled()
    expect(screen.getByText('Step 1: Trim whitespace (1 selected column)')).toBeInTheDocument()
  })

  it('clears the steps with a visible notice when a new file is imported', async () => {
    const harness = setup()

    await harness.openCsv('id,name\n1, Ada \n2,Grace\n', 'first.csv')
    await harness.addTrimStep()
    expect(screen.getByText('Step 1: Trim whitespace (all columns)')).toBeInTheDocument()

    const cleared = screen.getByRole('status', { name: 'Session cleared notice' })
    expect(cleared.textContent).toBe('')

    await harness.openCsv('id,name\n1,Grace\n', 'second.csv')

    expect(screen.getByRole('status', { name: 'Session cleared notice' })).toBe(cleared)
    expect(cleared).toHaveTextContent(CLEARED_NOTICE)
    expect(screen.getByText('No steps yet.')).toBeInTheDocument()
    expect(screen.getByText(/1 row imported → 1 row now; 0 steps/)).toBeInTheDocument()
    expect(screen.getByText('second.csv')).toBeInTheDocument()
    expect(harness.cleaning().operations).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText(CLEARED_NOTICE)).toBeNull()
    expect(screen.getByRole('status', { name: 'Session cleared notice' })).toBe(cleared)
    expect(cleared.textContent).toBe('')
  })
})

describe('cleaning workspace column selection', () => {
  const SPARSE_HEADER_CSV = 'id,name,\n1, Ada , padded ,more\n'

  it('disables unnamed and added columns and names the reason', async () => {
    const harness = setup()

    await harness.openCsv(SPARSE_HEADER_CSV)
    fireEvent.click(screen.getByLabelText('Selected columns'))

    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes).toHaveLength(4)
    expect(checkboxes.filter((box) => (box as HTMLInputElement).disabled)).toHaveLength(2)

    expect(screen.getByText('No header name; only All columns can include it.')).toBeInTheDocument()
    expect(screen.getByText('Added column; only All columns can include it.')).toBeInTheDocument()
    expect(screen.getByText('Choose at least one column to trim.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add step' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Preview effect' })).toBeDisabled()

    expect(harness.cleaning().operations).toEqual([])
  })

  it('trims only the selected named column and leaves the others untouched', async () => {
    const harness = setup()

    await harness.openCsv(SPARSE_HEADER_CSV)
    fireEvent.click(screen.getByLabelText('Selected columns'))
    fireEvent.click(screen.getByRole('checkbox', { name: 'name' }))

    expect(screen.queryByText('Choose at least one column to trim.')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add step' }))
    await harness.waitForApply()

    expect(screen.getByText('Step 1: Trim whitespace (1 selected column)')).toBeInTheDocument()
    expect(screen.getByText('1 value changed · 0 rows removed · Columns affected: name')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Cleaned' }))
    const cells = tableRegion('Cleaned data rows').querySelectorAll('tbody tr:first-child td')
    expect(cells).toHaveLength(4)
    expect(cells[0]?.textContent).toBe('1')
    expect(cells[0]?.getAttribute('data-changed')).toBeNull()
    expect(cells[1]?.textContent).toContain('Ada')
    expect(cells[1]?.getAttribute('data-changed')).toBe('true')
    expect(cells[2]?.textContent).toContain(' padded ')
    expect(cells[2]?.getAttribute('data-changed')).toBeNull()
    expect(cells[3]?.textContent).toContain('more')
  })
})

describe('cleaning workspace data view', () => {
  it('keeps imported-file record numbers in warnings after rows are removed', async () => {
    const harness = setup()

    // The short record is number 2 in the imported file; the empty first record is
    // removed, so record 2 must not be renumbered to 1.
    await harness.openCsv('id,name\n , \n1\n2,Grace\n')
    expect(screen.getByText(/Imported file records: 2/)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'removeEmptyRows' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add step' }))
    await harness.waitForApply()

    expect(screen.getByText(/3 rows imported → 2 rows now; 1 step/)).toBeInTheDocument()
    expect(screen.getByText(/Imported file records: 2/)).toBeInTheDocument()
    expect(screen.getByText(/Record numbers refer to the imported file/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Cleaned' }))
    expect(screen.getByText('1 row removed; removed rows are not shown.')).toBeInTheDocument()
    expect(bodyRows(tableRegion('Cleaned data rows'))).toHaveLength(2)
    expect(tableRegion('Cleaned data rows').textContent).not.toContain('Removed row')
  })

  it('reveals hidden characters in both views without changing cell values', async () => {
    const harness = setup()

    await harness.openCsv(`id,note\n1, a${TAB}b \n`)
    await harness.addTrimStep()

    expect(screen.getByRole('button', { name: 'Show hidden characters' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Show hidden characters' }))

    expect(screen.getByRole('button', { name: 'Hide hidden characters' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(tableRegion('Imported data rows').textContent).toContain(`${MIDDLE_DOT}a${RIGHT_ARROW}b${MIDDLE_DOT}`)

    fireEvent.click(screen.getByRole('button', { name: 'Cleaned' }))
    expect(tableRegion('Cleaned data rows').textContent).toContain(`a${RIGHT_ARROW}b`)

    const result = harness.cleaning().result
    if (result === null || !result.ok) throw new Error('the trim step did not produce cleaned data')
    expect(result.dataset.rows).toEqual([['1', `a${TAB}b`]])
  })

  it('paginates both views by 100 rows and keeps the exact total', async () => {
    const harness = setup()

    const rows = Array.from({ length: 250 }, (_, index) => `${index},value ${index}`).join('\n')
    await harness.openCsv(`id,name\n${rows}\n`)

    let region = tableRegion('Imported data rows')
    expect(bodyRows(region)).toHaveLength(100)
    expect(screen.getByText('Showing 100 of 250 rows')).toBeInTheDocument()
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    region = tableRegion('Imported data rows')
    expect(bodyRows(region)).toHaveLength(100)
    expect(bodyRows(region)[0]?.textContent).toContain('value 100')
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    region = tableRegion('Imported data rows')
    expect(bodyRows(region)).toHaveLength(50)
    expect(bodyRows(region)[0]?.textContent).toContain('value 200')
    expect(screen.getByText('Showing 50 of 250 rows')).toBeInTheDocument()
    expect(screen.getByText('Page 3 of 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Previous' }))
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument()

    await harness.addTrimStep()
    fireEvent.click(screen.getByRole('button', { name: 'Cleaned' }))

    region = tableRegion('Cleaned data rows')
    expect(bodyRows(region)).toHaveLength(100)
    expect(screen.getByText('Showing 100 of 250 rows')).toBeInTheDocument()
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    region = tableRegion('Cleaned data rows')
    expect(bodyRows(region)).toHaveLength(100)
    expect(bodyRows(region)[0]?.textContent).toContain('value 100')
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument()
  })
})

describe('cleaning workspace navigation', () => {
  async function uploadViaInput(fileName: string, text: string): Promise<void> {
    const input = screen.getByLabelText('Choose a CSV file')
    await act(async () => {
      fireEvent.change(input, {
        target: { files: [new File([encode(text).slice()], fileName)] },
      })
    })
  }

  it('continues to cleaning after a successful import', async () => {
    setup('/import')

    await uploadViaInput('staff.csv', 'id,name\n1,Ada\n')
    const button = await screen.findByRole('button', { name: 'Continue to cleaning' })
    fireEvent.click(button)

    expect(await screen.findByRole('heading', { level: 1, name: 'Cleaning workspace' })).toBeInTheDocument()
    expect(screen.getByText('staff.csv')).toBeInTheDocument()
    expect(screen.getByText(/1 row imported → 1 row now; 0 steps/)).toBeInTheDocument()
  })

  it('offers no continue button while the import has failed', async () => {
    setup('/import')

    await uploadViaInput('broken.csv', 'id,name\n1,"oops\n')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The file could not be read as CSV.',
    )
    expect(screen.queryByRole('button', { name: 'Continue to cleaning' })).toBeNull()
  })
})


describe('B8.2 calculated column preview', () => {
  it('previews and explicitly adds a calculated column to the CSV cleaning result', async () => {
    const harness = setup()
    await harness.openCsv('id,amount\n1,10\n2,5')

    fireEvent.change(screen.getByLabelText('Advanced operation'), { target: { value: 'calculated' } })
    fireEvent.change(screen.getByLabelText('New column name'), { target: { value: 'Double amount' } })
    fireEvent.change(screen.getByLabelText('Expression'), { target: { value: 'NUMBER(COL("amount")) * 2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preview advanced operation' }))

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Preview: Add calculated column Double amount/ })).toBeInTheDocument()
    })
    expect(screen.getByText(/This preview does not change the working data/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Add step' }))
    await harness.waitForApply()
    const result = harness.cleaning().result
    expect(result?.ok).toBe(true)
    if (result?.ok) {
      expect(result.dataset.columns.map((column) => column.name)).toEqual(['id', 'amount', 'Double amount'])
      expect(result.dataset.rows.map((row) => row[2])).toEqual(['20', '10'])
    }
  })

  it('shows calculated-cell errors by imported record and output column in the preview', async () => {
    const harness = setup()
    await harness.openCsv('id,amount\n1,10\n2,20')

    fireEvent.change(screen.getByLabelText('Advanced operation'), { target: { value: 'calculated' } })
    fireEvent.change(screen.getByLabelText('New column name'), { target: { value: 'Division' } })
    fireEvent.change(screen.getByLabelText('Expression'), { target: { value: 'NUMBER(COL("amount")) / 0' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preview advanced operation' }))

    await waitFor(() => {
      expect(screen.getByRole('status', { name: 'Calculated cell errors' })).toHaveTextContent('2 calculated cell error(s)')
    })
    expect(screen.getByRole('status', { name: 'Calculated cell errors' })).toHaveTextContent('Imported record 1')
    expect(screen.getByRole('status', { name: 'Calculated cell errors' })).toHaveTextContent('Division')
  })
})
