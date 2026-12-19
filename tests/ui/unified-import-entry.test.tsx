import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'

import { UnifiedImportEntry } from '../../src/ui/clean/UnifiedImportEntry'

const { mockImport, mockAdopt, mockNavigate, mockDetectFormat } = vi.hoisted(() => ({ mockImport: vi.fn(), mockAdopt: vi.fn(), mockNavigate: vi.fn(), mockDetectFormat: vi.fn() }))
vi.mock('../../src/ui/compute/compute-engine-context', () => ({ useComputeEngine: () => ({ import: mockImport }) }))
vi.mock('../../src/ui/import-session-context', () => ({ useImportSession: () => ({ adoptImport: mockAdopt }) }))
vi.mock('../../src/core/import/read-file', () => ({ readFileBytes: vi.fn(async () => new Uint8Array([65, 44, 66, 10, 49, 44, 50])) }))
vi.mock('../../src/core/import/detect-format', () => ({ detectFormat: mockDetectFormat }))
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>()
  return { ...actual, useNavigate: () => mockNavigate, useLocation: () => ({ search: '' }) }
})

describe('UnifiedImportEntry', () => {
  beforeEach(() => {
    mockImport.mockReset()
    mockAdopt.mockReset()
    mockNavigate.mockReset()
    mockDetectFormat.mockReset()
    mockDetectFormat.mockReturnValue({ format: 'unknown', reason: 'test', hints: { extension: null, mimeType: null } })
    mockImport.mockResolvedValue({
      ok: true,
      dataset: { columns: [], rows: [] },
      warnings: [],
      settingsUsed: { delimiter: ',', encoding: 'utf-8', headerRecordIndex: 1 },
      detected: { delimiter: ',', delimiterSource: 'detected' },
      ignoredRecords: [],
    })
  })

  test('exposes one accessible file picker for CSV and XLSX', () => {
    render(<MemoryRouter><UnifiedImportEntry /></MemoryRouter>)
    expect(screen.getByRole('button', { name: 'Import' })).toBeTruthy()
    expect(screen.getByLabelText('Choose a CSV or Excel workbook').getAttribute('accept')).toContain('.csv')
    expect(screen.getByLabelText('Choose a CSV or Excel workbook').getAttribute('accept')).toContain('.xlsx')
  })

  test('validates CSV before adopting it and routing to the existing CSV preview', async () => {
    mockDetectFormat.mockReturnValue({ format: 'csv', reason: 'text', hints: { extension: '.csv', mimeType: 'text/csv' } })
    render(<MemoryRouter><UnifiedImportEntry /></MemoryRouter>)
    const file = new File(['A,B\\n1,2'], 'sample.csv', { type: 'text/csv' })
    fireEvent.change(screen.getByLabelText('Choose a CSV or Excel workbook'), { target: { files: [file] } })
    await waitFor(() => expect(mockAdopt).toHaveBeenCalledTimes(1))
    expect(mockNavigate).toHaveBeenCalledWith('/import?unified=1')
  })

  test('routes an XLSX selection into the existing Excel worker flow', async () => {
    mockDetectFormat.mockReturnValue({ format: 'xlsx', reason: 'xlsx package', hints: { extension: '.xlsx', mimeType: null } })
    render(<MemoryRouter><UnifiedImportEntry /></MemoryRouter>)
    const file = new File(['workbook'], 'sample.xlsx')
    fireEvent.change(screen.getByLabelText('Choose a CSV or Excel workbook'), { target: { files: [file] } })
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/excel?unified=1', { state: { unifiedImportFile: file } }))
    expect(mockAdopt).not.toHaveBeenCalled()
  })

  test('rejects unsupported file types with an accessible message', async () => {
    render(<MemoryRouter><UnifiedImportEntry /></MemoryRouter>)
    const file = new File([new Uint8Array([0, 0, 0, 0])], 'bad.bin', { type: 'application/octet-stream' })
    fireEvent.change(screen.getByLabelText('Choose a CSV or Excel workbook'), { target: { files: [file] } })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Unsupported file type'))
    expect(mockAdopt).not.toHaveBeenCalled()
  })
})
