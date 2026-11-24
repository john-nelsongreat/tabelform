// @vitest-environment jsdom

import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { Column, Dataset } from '../../src/core/types'
import { NUMERIC_CELL, PagedTable } from '../../src/ui/PagedTable'

function column(name: string, index: number): Column {
  return { id: `c${index}`, name, occurrence: 1, rawHeader: name, synthetic: false }
}

function dataset(names: string[], rows: string[][]): Dataset {
  return { columns: names.map(column), rows }
}

/** jsdom cannot resolve a Tailwind class into a declaration, so these tests pin which class each cell
 *  carries; the rendered alignment, mono family, striping and sticky header are proven in
 *  e2e/clean-layout.spec.ts against the production CSS. */
function renderTable(data: Dataset): { heads: Element[]; body: Element[][] } {
  const { container } = render(
    <PagedTable
      dataset={data}
      caption="Typed data"
      regionLabel="Imported data rows"
      emptyMessage="The header has no data records under it."
      showHidden={false}
    />,
  )
  return {
    heads: [...container.querySelectorAll('thead th')],
    body: [...container.querySelectorAll('tbody tr')].map((row) => [
      ...row.querySelectorAll('td'),
    ]),
  }
}

describe('numeric column rule', () => {
  it('classifies a column from every non-empty sampled value', () => {
    const { heads, body } = renderTable(
      dataset(
        ['id', 'price', 'qty', 'sku', 'item'],
        [
          ['00001', '1.50', '10', '0001', 'Widget'],
          ['00002', '2.00', '', '0002', 'Gadget'],
          ['00003', '3.25', '5', 'SKU-0001', 'Doohickey'],
        ],
      ),
    )

    for (const index of [0, 1, 2]) {
      expect(heads[index]).toHaveClass('text-end')
      for (const row of body) {
        expect(row[index]).toHaveClass('text-end')
        expect(row[index]).toHaveClass('font-mono')
        expect(row[index]).toHaveClass('tabular-nums')
      }
    }

    for (const index of [3, 4]) {
      expect(heads[index]).toHaveClass('text-start')
      expect(heads[index]).not.toHaveClass('text-end')
      for (const row of body) {
        expect(row[index]).toHaveClass('text-start')
        expect(row[index]).not.toHaveClass('font-mono')
        expect(row[index]).not.toHaveClass('tabular-nums')
      }
    }
  })

  it('leaves a column of nothing but empty cells left-aligned', () => {
    const { heads, body } = renderTable(dataset(['notes'], [[''], ['']]))

    expect(heads[0]).toHaveClass('text-start')
    expect(body[0]?.[0]).toHaveClass('text-start')
  })

  it('samples 200 rows: one beyond the window is ignored, one inside it decides', () => {
    const rows = Array.from({ length: 250 }, (_, index) => [
      index === 240 ? 'not a number' : String(index + 1),
      index === 199 ? 'not a number' : String(index + 1),
    ])
    const { heads, body } = renderTable(dataset(['past-window', 'in-window'], rows))

    expect(heads[0]).toHaveClass('text-end')
    expect(heads[1]).toHaveClass('text-start')
    // Only rows 0-99 are on the first page, yet row 199 still demotes its column.
    expect(body).toHaveLength(100)
    expect(body[0]?.[0]).toHaveClass('text-end')
    expect(body[0]?.[1]).toHaveClass('text-start')
  })
})

describe('NUMERIC_CELL', () => {
  it.each(['0', '007', '-12', '1.50', '.5', '-.5', '900719925474099312345'])(
    'accepts %s',
    (value) => {
      expect(NUMERIC_CELL.test(value)).toBe(true)
    },
  )

  it.each([
    '',
    ' ',
    ' 12',
    '12 ',
    '12.',
    '1,500',
    '1e5',
    '$12',
    'SKU-0001',
    '0800 000 0001',
    'NaN',
    '+1',
  ])('rejects %s', (value) => {
    expect(NUMERIC_CELL.test(value)).toBe(false)
  })
})

describe('cell rendering is the parsed string', () => {
  it('keeps leading zeros, long identifiers and surrounding spaces byte-for-byte', () => {
    const values = [
      '007',
      '900719925474099312345',
      ' Àdùkẹ́ ',
      '123456789012345678901234567890',
      '12.',
      '0800 000 0001',
    ]
    const { body } = renderTable(dataset(['a', 'b', 'c', 'd', 'e', 'f'], [values]))

    expect((body[0] ?? []).map((cell) => cell.textContent)).toStrictEqual(values)
  })

  it('right-aligns a numeric column without changing what the cell says', () => {
    const { body } = renderTable(dataset(['id'], [['00001'], ['00010']]))

    expect(body.map((row) => row[0]?.textContent)).toStrictEqual(['00001', '00010'])
    expect(body[0]?.[0]).toHaveClass('text-end')
  })
})

describe('table surface and focus tokens', () => {
  it('alternates the two surface tokens down the body', () => {
    const { body } = renderTable(
      dataset(['note'], [['a'], ['b'], ['c'], ['d'], ['e']]),
    )
    const rows = body.map((row) => row[0]?.parentElement)

    for (const index of [0, 2, 4]) {
      expect(rows[index]).toHaveClass('bg-surface')
      expect(rows[index]).not.toHaveClass('bg-surface-muted')
    }
    for (const index of [1, 3]) {
      expect(rows[index]).toHaveClass('bg-surface-muted')
    }
  })

  it('uses the focus token for the region and both pager buttons', () => {
    const { container } = render(
      <PagedTable
        dataset={dataset(['id'], [['1'], ['2']])}
        caption="Tokenised"
        regionLabel="Imported data rows"
        emptyMessage="none"
        showHidden={false}
      />,
    )

    const buttons = [...container.querySelectorAll('button')]
    expect(buttons).toHaveLength(2)
    for (const element of [container.querySelector('[role="region"]'), ...buttons]) {
      expect(element?.className).toContain('outline-focus')
      expect(element?.className ?? '').not.toContain('outline-slate-500')
    }
  })

  it('caps the scroll region so the sticky header has somewhere to stick to', () => {
    const { container } = render(
      <PagedTable
        dataset={dataset(['id'], [['1']])}
        caption="Scrollable"
        regionLabel="Imported data rows"
        emptyMessage="none"
        showHidden={false}
      />,
    )

    const region = container.querySelector('[role="region"]')
    expect(region?.className).toContain('overflow-auto')
    expect(region?.className).toContain('max-h-[60vh]')
    expect(container.querySelector('thead th')?.className).toContain('sticky')
  })
})
