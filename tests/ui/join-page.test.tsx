// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test } from 'vitest'

import { JoinPage } from '../../src/ui/JoinPage.tsx'

function csvFile(name: string, content: string): File {
  return new File([content], name, { type: 'text/csv' })
}

afterEach(cleanup)

describe('JoinPage', () => {
  test('previews exact cardinality and requires a reviewed analysis before creating a join', async () => {
    render(<JoinPage />)

    await act(async () => { fireEvent.change(screen.getByLabelText('Left CSV dataset'), {
      target: { files: [csvFile('left.csv', 'id,value\n1,L1\n1,L2\n2,L3\n')] },
    }) })
    await act(async () => { fireEvent.change(screen.getByLabelText('Right CSV dataset'), {
      target: { files: [csvFile('right.csv', 'id,value\n1,R1\n3,R3\n')] },
    }) })

    await waitFor(() => expect(screen.getByText('left.csv · 3 rows')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByText('right.csv · 2 rows')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Create joined dataset' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Analyze join cardinality' }))
    await waitFor(() => expect(screen.getByText('3', { selector: 'strong' })).toBeInTheDocument())
    expect(screen.getByText(/Duplicate keys will multiply rows/)).toBeInTheDocument()
    expect(screen.getByText('Duplicate-key samples')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Create joined dataset' }))
    await waitFor(() => expect(screen.getByRole('heading', { name: '4. Joined dataset preview' })).toBeInTheDocument())
    expect(screen.getByText(/3 rows · 3 columns/)).toBeInTheDocument()
    expect(screen.getByText('L1')).toBeInTheDocument()
    expect(screen.getAllByText('R1')).toHaveLength(2)
    expect(screen.getByText('L3')).toBeInTheDocument()
  })

  test('rejects a non-CSV file before parsing', async () => {
    render(<JoinPage />)
    fireEvent.change(screen.getByLabelText('Left CSV dataset'), {
      target: { files: [new File(['not a csv'], 'notes.txt', { type: 'text/plain' })] },
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a CSV file for the left source')
  })
})
