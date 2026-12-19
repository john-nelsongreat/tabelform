// @vitest-environment jsdom

import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, test } from 'vitest'

import { PagedTable } from '../../src/ui/PagedTable'
import type { Column, Dataset } from '../../src/core/types'

const columns: Column[] = [{ id: 'amount', name: 'Amount', occurrence: 1, rawHeader: 'Amount', synthetic: false }]
const rows = Array.from({ length: 250 }, (_, index) => [String(index + 1)])
const dataset: Dataset = { columns, rows, rowCount: rows.length }

describe('PagedTable quality-reference navigation', () => {
  test('moves to the page containing a referenced row and focuses it', async () => {
    render(
      <PagedTable
        dataset={dataset}
        caption="Sample"
        regionLabel="Sample rows"
        emptyMessage="No rows"
        showHidden={false}
        focusRowIndex={150}
        focusColumnId="amount"
      />,
    )
    await waitFor(() => expect(screen.getByText('Page 2 of 3')).toBeTruthy())
    const row = document.getElementById('dataset-row-150')
    expect(row).toBeTruthy()
    expect(row).toHaveFocus()
    expect(document.getElementById('dataset-column-amount')).toBeTruthy()
  })
})
