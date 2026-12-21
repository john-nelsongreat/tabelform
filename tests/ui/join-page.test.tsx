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
    await waitFor(() => expect(screen.getByText('left.csv · 3 rows')).toBeInTheDocument())
    await act(async () => { fireEvent.change(screen.getByLabelText('Right CSV dataset'), {
      target: { files: [csvFile('right.csv', 'id,value\n1,R1\n3,R3\n')] },
    }) })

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


  test('supports Windows-1252 decoding for an individual source file', async () => {
    render(<JoinPage />)
    fireEvent.change(screen.getByLabelText('Left CSV encoding'), { target: { value: 'windows-1252' } })
    const prefix = new TextEncoder().encode('id,name\n1,caf')
    const suffix = new TextEncoder().encode('\n')
    const latinBytes = new Uint8Array(prefix.length + 1 + suffix.length)
    latinBytes.set(prefix, 0)
    latinBytes[prefix.length] = 0xe9
    latinBytes.set(suffix, prefix.length + 1)
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Left CSV dataset'), {
        target: { files: [new File([latinBytes], 'latin.csv', { type: 'text/csv' })] },
      })
    })
    await waitFor(() => expect(screen.getByText('latin.csv · 1 row')).toBeInTheDocument())
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Right CSV dataset'), {
        target: { files: [csvFile('right.csv', 'id,other\n1,R\n')] },
      })
    })
    await waitFor(() => expect(screen.getByText('right.csv · 1 row')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Analyze join cardinality' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create joined dataset' }))
    await waitFor(() => expect(screen.getByRole('heading', { name: '4. Joined dataset preview' })).toBeInTheDocument())
    expect(screen.getByText('café')).toBeInTheDocument()
  })


  test('clears a loaded source when its encoding changes to prevent mixed decoding', async () => {
    render(<JoinPage />)
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Left CSV dataset'), {
        target: { files: [csvFile('left.csv', 'id,name\\n1,Ada\\n')] },
      })
    })
    await waitFor(() => expect(screen.getByText('left.csv · 1 row')).toBeInTheDocument())
    fireEvent.change(screen.getByLabelText('Left CSV encoding'), { target: { value: 'windows-1252' } })
    expect(screen.queryByText('left.csv · 1 row')).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('source was cleared because its encoding changed')
  })

  test('rejects a non-CSV file before parsing', async () => {
    render(<JoinPage />)
    fireEvent.change(screen.getByLabelText('Left CSV dataset'), {
      target: { files: [new File(['not a csv'], 'notes.txt', { type: 'text/plain' })] },
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a CSV file for the left source')
  })
})
