// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, test } from 'vitest'

import { UnifiedImportButton } from '../../src/ui/UnifiedImportButton'

function Destination() {
  const location = useLocation()
  const state = location.state as { importFile?: File } | null
  return (
    <output>
      {location.pathname}{location.search}|{state?.importFile?.name ?? 'no-file'}
    </output>
  )
}

function renderPicker(path = '/clean?projectId=project-1') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/clean" element={<UnifiedImportButton />} />
        <Route path="/import" element={<Destination />} />
        <Route path="/excel" element={<Destination />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('unified Cleaning workspace import entry', () => {
  test('routes CSV files to the existing CSV import flow and preserves project context', () => {
    renderPicker()
    const file = new File(['name,value\nA,1'], 'customers.csv', { type: 'text/csv' })
    fireEvent.change(screen.getByLabelText('Choose a CSV or Excel file'), { target: { files: [file] } })
    expect(screen.getByText('/import?projectId=project-1|customers.csv')).toBeTruthy()
  })

  test('routes XLSX files to the existing Excel workbook flow', () => {
    renderPicker('/clean')
    const file = new File(['not a real workbook'], 'report.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    fireEvent.change(screen.getByLabelText('Choose a CSV or Excel file'), { target: { files: [file] } })
    expect(screen.getByText('/excel|report.xlsx')).toBeTruthy()
  })

  test('rejects unsupported file extensions accessibly without navigating', () => {
    renderPicker('/clean')
    const file = new File(['data'], 'legacy.xls', { type: 'application/vnd.ms-excel' })
    fireEvent.change(screen.getByLabelText('Choose a CSV or Excel file'), { target: { files: [file] } })
    expect(screen.getByRole('alert').textContent).toContain('Unsupported file type')
    expect(screen.queryByText('/excel|legacy.xls')).toBeNull()
    expect(screen.queryByText('/import|legacy.xls')).toBeNull()
  })

  test('supports CSV text files and extension matching without trusting MIME alone', () => {
    renderPicker('/clean')
    const file = new File(['a,b'], 'table.txt', { type: 'text/plain' })
    fireEvent.change(screen.getByLabelText('Choose a CSV or Excel file'), { target: { files: [file] } })
    expect(screen.getByText('/import|table.txt')).toBeTruthy()
  })
})
