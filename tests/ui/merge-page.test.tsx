// @vitest-environment jsdom
import { afterEach, describe, expect, test } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { MergePage } from '../../src/ui/MergePage.tsx'

afterEach(cleanup)

function csvFile(name: string, contents: string) {
  return new File([contents], name, { type: 'text/csv' })
}

async function loadPair(leftContents: string, rightContents: string) {
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Left CSV dataset'), {
      target: { files: [csvFile('left.csv', leftContents)] },
    })
  })
  await waitFor(() => expect(screen.getByText(/left\.csv · \d+ rows?/)).toBeInTheDocument())
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Right CSV dataset'), {
      target: { files: [csvFile('right.csv', rightContents)] },
    })
  })
  await waitFor(() => expect(screen.getByText(/right\.csv · \d+ rows?/)).toBeInTheDocument())
}

describe('merge preview and confirmation workspace', () => {
  test('requires preview and confirmation, supports cancellation, then creates a derived dataset', async () => {
    render(<MergePage />)
    await loadPair(
      'id,name,status,left_note\n1,Ada,old,L1\n2,Bob,steady,L2\n',
      'id,name,status,right_note\n1,Ada,new,R1\n3,Cat,new,R3\n',
    )
    fireEvent.change(screen.getByLabelText('Conflicting value policy'), { target: { value: 'prefer-right' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preview merge' }))
    await waitFor(() => expect(screen.getByText('Conflicting values')).toBeInTheDocument())
    expect(screen.getByText('Unmatched row samples')).toBeInTheDocument()
    expect(screen.getByText('Projected output schema')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Review merge' })).toBeEnabled()
    expect(screen.queryByRole('heading', { name: '4. Merged dataset preview' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Review merge' }))
    expect(screen.getByRole('dialog', { name: 'Confirm merge creation' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '4. Merged dataset preview' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Review merge' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and create merged dataset' }))
    await waitFor(() => expect(screen.getByRole('heading', { name: '4. Merged dataset preview' })).toBeInTheDocument())
    expect(screen.getByText(/3 rows · 5 columns/)).toBeInTheDocument()
    expect(screen.getAllByText('new').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('left.csv · 2 rows')).toBeInTheDocument()
    expect(screen.getByText('right.csv · 2 rows')).toBeInTheDocument()
  })

  test('blocks conflicting values until a side policy is explicitly selected', async () => {
    render(<MergePage />)
    await loadPair('id,status\n1,left\n', 'id,status\n1,right\n')
    fireEvent.click(screen.getByRole('button', { name: 'Preview merge' }))
    await waitFor(() => expect(screen.getByText(/Choose Prefer left or Prefer right/)).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Review merge' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Conflicting value policy'), { target: { value: 'prefer-left' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preview merge' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Review merge' })).toBeEnabled())
  })

  test('shows duplicate-key conflicts and refuses ambiguous merges', async () => {
    render(<MergePage />)
    await loadPair('id,value\n1,A\n1,B\n', 'id,value\n1,C\n')
    fireEvent.change(screen.getByLabelText('Conflicting value policy'), { target: { value: 'prefer-left' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preview merge' }))
    await waitFor(() => expect(screen.getByText('Duplicate-key conflicts')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Review merge' })).toBeDisabled()
  })
})
