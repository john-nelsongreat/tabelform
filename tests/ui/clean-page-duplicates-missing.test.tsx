// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'

import { CleanPage } from '../../src/ui/CleanPage'
import { CleaningSessionProvider } from '../../src/ui/cleaning-session'
import { useCleaningSession, type CleaningSessionValue } from '../../src/ui/cleaning-session-context'
import { ImportSessionProvider } from '../../src/ui/import-session'
import { useImportSession, type ImportSessionValue } from '../../src/ui/import-session-context'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)
const LONG_VALUE = 'x'.repeat(1000)

function setup() {
  let importSession: ImportSessionValue | undefined
  let cleaningSession: CleaningSessionValue | undefined

  function Probe() {
    importSession = useImportSession()
    cleaningSession = useCleaningSession()
    return null
  }

  render(
    <MemoryRouter initialEntries={['/clean']}>
      <ImportSessionProvider>
        <CleaningSessionProvider>
          <Routes>
            <Route path="/clean" element={<CleanPage />} />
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

  async function addStep(): Promise<void> {
    fireEvent.click(screen.getByRole('button', { name: 'Add step' }))
    await waitFor(
      () => {
        if (cleaning().result === null || cleaning().isApplying) {
          throw new Error('steps still applying')
        }
      },
    )
  }

  return { cleaning, openCsv, addStep }
}

function bodyRows(name: 'Imported data rows' | 'Cleaned data rows'): Element[] {
  return Array.from(screen.getByRole('region', { name }).querySelectorAll('tbody tr'))
}

afterEach(() => {
  cleanup()
})

describe('duplicates form', () => {
  const SPARSE_HEADER_CSV = 'id,name,\n1, Ada , padded ,more\n'

  it('disables unnamed and added columns, keeps safe defaults, and requires a key column', async () => {
    const harness = setup()

    await harness.openCsv(SPARSE_HEADER_CSV)
    fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'removeDuplicates' } })

    expect(screen.getByText(/Only the key columns decide duplicates/)).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Case sensitive' })).toBeChecked()
    expect(
      screen.getByRole('checkbox', {
        name: 'Ignore leading and trailing spaces when comparing',
      }),
    ).not.toBeChecked()
    expect(screen.getByLabelText('First row')).toBeChecked()
    expect(screen.getByLabelText('Last row')).not.toBeChecked()

    fireEvent.click(screen.getByLabelText('Selected columns'))

    // Four column checkboxes plus the two comparison checkboxes.
    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes).toHaveLength(6)
    expect(checkboxes.filter((box) => (box as HTMLInputElement).disabled)).toHaveLength(2)
    expect(screen.getByText('No header name; only All columns can include it.')).toBeInTheDocument()
    expect(screen.getByText('Added column; only All columns can include it.')).toBeInTheDocument()
    expect(screen.getByText('Choose at least one column to compare.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add step' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Preview effect' })).toBeDisabled()

    fireEvent.click(screen.getByRole('checkbox', { name: 'name' }))
    expect(screen.queryByText('Choose at least one column to compare.')).toBeNull()
    expect(screen.getByRole('button', { name: 'Add step' })).toBeEnabled()
    expect(harness.cleaning().operations).toEqual([])
  })

  it('previews the first-row survivor with its kept record and leaves the step list alone', async () => {
    const harness = setup()

    await harness.openCsv('id,name,note\n1,Ada,a\n2,Ada,b\n3,Grace,c\n')
    fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'removeDuplicates' } })
    fireEvent.click(screen.getByLabelText('Selected columns'))
    fireEvent.click(screen.getByRole('checkbox', { name: 'name' }))

    fireEvent.click(screen.getByRole('button', { name: 'Preview effect' }))

    expect(
      screen.getByRole('heading', {
        name: 'Preview: Remove duplicates (1 selected column; keep first)',
      }),
    ).toBeInTheDocument()
    expect(screen.getByText('Rows removed: 1')).toBeInTheDocument()
    expect(screen.getByText('Values changed: 0')).toBeInTheDocument()
    expect(screen.getByText('Columns affected: name')).toBeInTheDocument()
    expect(
      screen.getByText(/Imported record 2: 2 \| Ada \| b — kept: imported record 1/),
    ).toBeInTheDocument()

    expect(screen.getByText('No steps yet.')).toBeInTheDocument()
    expect(screen.getByText(/3 rows imported → 3 rows now; 0 steps/)).toBeInTheDocument()
    expect(harness.cleaning().operations).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('heading', { name: /Preview:/ })).toBeNull()
    expect(harness.cleaning().operations).toEqual([])
  })

  it('applies keep-last and shows the last survivor at its own position', async () => {
    const harness = setup()

    await harness.openCsv('id,name,note\n1,Ada,a\n2,Ada,b\n3,Grace,c\n')
    fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'removeDuplicates' } })
    fireEvent.click(screen.getByLabelText('Selected columns'))
    fireEvent.click(screen.getByRole('checkbox', { name: 'name' }))
    fireEvent.click(screen.getByLabelText('Last row'))

    fireEvent.click(screen.getByRole('button', { name: 'Preview effect' }))
    expect(
      screen.getByRole('heading', {
        name: 'Preview: Remove duplicates (1 selected column; keep last)',
      }),
    ).toBeInTheDocument()
    expect(screen.getByText('Rows removed: 1')).toBeInTheDocument()
    expect(
      screen.getByText(/Imported record 1: 1 \| Ada \| a — kept: imported record 2/),
    ).toBeInTheDocument()

    await harness.addStep()

    expect(
      screen.getByText('0 values changed · 1 row removed · Columns affected: name'),
    ).toBeInTheDocument()
    expect(screen.getByText(/3 rows imported → 2 rows now; 1 step/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Cleaned' }))
    expect(bodyRows('Cleaned data rows')).toHaveLength(2)
    expect(screen.getByRole('cell', { name: '2' })).toBeInTheDocument()
    expect(screen.queryByRole('cell', { name: '1' })).toBeNull()

    const result = harness.cleaning().result
    if (result === null || !result.ok) throw new Error('the duplicate step did not produce data')
    expect(result.dataset.rows).toEqual([
      ['2', 'Ada', 'b'],
      ['3', 'Grace', 'c'],
    ])
  })
})

describe('missing values form', () => {
  it('validates the fill value live, keeps strings verbatim, and marks filled cells', async () => {
    const harness = setup()

    await harness.openCsv('id,name\n1,Ada\n2,\n3,Grace\n')
    fireEvent.change(screen.getByLabelText('Operation'), {
      target: { value: 'handleMissingValues' },
    })

    expect(
      screen.getByText(
        'A cell is missing only when it is exactly empty. Cells containing only spaces are not missing; trim first to make them empty.',
      ),
    ).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'fill' } })
    const fillInput = screen.getByLabelText('Fill value')
    expect(screen.getByText('Enter a value to fill missing cells.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add step' })).toBeDisabled()

    fireEvent.click(screen.getByRole('checkbox', { name: 'name' }))
    expect(screen.getByRole('button', { name: 'Add step' })).toBeDisabled()

    fireEvent.change(fillInput, { target: { value: 'x'.repeat(1001) } })
    expect(screen.getByText('Use 1000 characters or fewer.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add step' })).toBeDisabled()

    fireEvent.change(fillInput, { target: { value: LONG_VALUE } })
    expect(screen.queryByText('Use 1000 characters or fewer.')).toBeNull()
    expect(screen.getByRole('button', { name: 'Add step' })).toBeEnabled()

    fireEvent.change(fillInput, { target: { value: '00' } })
    expect(screen.getByRole('button', { name: 'Preview effect' })).toBeEnabled()

    await harness.addStep()

    expect(
      screen.getByText('1 value changed · 0 rows removed · Columns affected: name'),
    ).toBeInTheDocument()
    expect(harness.cleaning().operations).toEqual([
      {
        type: 'handleMissingValues',
        action: { kind: 'fill', columns: [{ name: 'name', occurrence: 1 }], value: '00' },
      },
    ])

    const result = harness.cleaning().result
    if (result === null || !result.ok) throw new Error('the fill step did not produce data')
    expect(result.dataset.rows).toEqual([
      ['1', 'Ada'],
      ['2', '00'],
      ['3', 'Grace'],
    ])

    fireEvent.click(screen.getByRole('button', { name: 'Cleaned' }))
    const changed = screen
      .getByRole('region', { name: 'Cleaned data rows' })
      .querySelectorAll('[data-changed="true"]')
    expect(changed).toHaveLength(1)
    expect(changed[0]?.textContent).toContain('00')
    expect(changed[0]?.textContent).toContain('Changed')
  })

  it('associates the fill-value guidance and error with the fill input', async () => {
    const harness = setup()

    await harness.openCsv('id,name\n1,Ada\n2,\n')
    fireEvent.change(screen.getByLabelText('Operation'), {
      target: { value: 'handleMissingValues' },
    })
    fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'fill' } })

    const fillInput = screen.getByLabelText('Fill value')
    expect(fillInput).toHaveAttribute('aria-invalid', 'true')
    expect(fillInput).toHaveAccessibleDescription('Enter a value to fill missing cells.')

    fireEvent.change(fillInput, { target: { value: 'n/a' } })
    expect(fillInput).toHaveAttribute('aria-invalid', 'false')
    expect(fillInput).toHaveAccessibleDescription(
      '1 to 1000 characters. The value is stored as plain text.',
    )
  })


  it('removes rows for any missing value and for all missing values with exact counts', async () => {
    const harness = setup()

    await harness.openCsv('id,name,email\n1,Ada,\n2,,\n3,,c@x\n4,Ada,d@x\n')
    fireEvent.change(screen.getByLabelText('Operation'), {
      target: { value: 'handleMissingValues' },
    })
    fireEvent.click(screen.getByRole('checkbox', { name: 'name' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'email' }))

    expect(screen.getByLabelText('Any selected column is missing')).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Preview effect' }))
    expect(
      screen.getByRole('heading', {
        name: 'Preview: Remove rows with missing values (2 columns; any missing)',
      }),
    ).toBeInTheDocument()
    expect(screen.getByText('Rows removed: 3')).toBeInTheDocument()
    expect(screen.getByText('Columns affected: name, email')).toBeInTheDocument()
    expect(harness.cleaning().operations).toEqual([])

    fireEvent.click(screen.getByLabelText('All selected columns are missing'))
    fireEvent.click(screen.getByRole('button', { name: 'Preview effect' }))
    expect(screen.getByText('Rows removed: 1')).toBeInTheDocument()

    await harness.addStep()

    expect(
      screen.getByText('0 values changed · 1 row removed · Columns affected: name, email'),
    ).toBeInTheDocument()
    expect(screen.getByText(/4 rows imported → 3 rows now; 1 step/)).toBeInTheDocument()

    const result = harness.cleaning().result
    if (result === null || !result.ok) throw new Error('the drop step did not produce data')
    expect(result.dataset.rows).toEqual([
      ['1', 'Ada', ''],
      ['3', '', 'c@x'],
      ['4', 'Ada', 'd@x'],
    ])
  })

  it('reports whitespace-only cells in the preview and step list without treating them as missing', async () => {
    const harness = setup()

    await harness.openCsv('id,name,note\n1,Ada,   \n2,,x\n3,Grace,\n')
    fireEvent.change(screen.getByLabelText('Operation'), {
      target: { value: 'handleMissingValues' },
    })
    fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'fill' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'note' }))
    fireEvent.change(screen.getByLabelText('Fill value'), { target: { value: 'none' } })

    fireEvent.click(screen.getByRole('button', { name: 'Preview effect' }))

    expect(screen.getByText('Values changed: 1')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Whitespace-only cells in the selected columns: 1. They are not treated as missing.',
      ),
    ).toBeInTheDocument()

    await harness.addStep()

    expect(
      screen.getByText(
        'Whitespace-only cells in the selected columns: 1. They are not treated as missing.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText('1 value changed · 0 rows removed · Columns affected: note'),
    ).toBeInTheDocument()

    const result = harness.cleaning().result
    if (result === null || !result.ok) throw new Error('the fill step did not produce data')
    expect(result.steps[0]?.notes).toEqual([
      { code: 'whitespace-only-cells-not-missing', count: 1 },
    ])
    expect(result.dataset.rows).toEqual([
      ['1', 'Ada', '   '],
      ['2', '', 'x'],
      ['3', 'Grace', 'none'],
    ])
  })

  it('leaves the ready state once a missing-values form loses its column selection', async () => {
    const harness = setup()

    await harness.openCsv('id,name\n1,\n')
    fireEvent.change(screen.getByLabelText('Operation'), {
      target: { value: 'handleMissingValues' },
    })
    expect(screen.getByRole('button', { name: 'Add step' })).toBeDisabled()
    expect(screen.getByText('Choose at least one column.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox', { name: 'name' }))
    expect(screen.getByRole('button', { name: 'Add step' })).toBeEnabled()

    fireEvent.click(screen.getByRole('checkbox', { name: 'name' }))
    expect(screen.getByRole('button', { name: 'Add step' })).toBeDisabled()
    expect(harness.cleaning().operations).toEqual([])
  })
})
