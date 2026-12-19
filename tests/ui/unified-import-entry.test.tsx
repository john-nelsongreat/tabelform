import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'

import { UnifiedImportEntry } from '../../src/ui/clean/UnifiedImportEntry'

const { mockImport, mockAdopt, mockNavigate } = vi.hoisted(() => ({ mockImport: vi.fn(), mockAdopt: vi.fn(), mockNavigate: vi.fn() }))
vi.mock('../../src/ui/compute/compute-engine-context', () => ({ useComputeEngine: () => ({ import: mockImport }) }))
vi.mock('../../src/ui/import-session-context', () => ({ useImportSession: () => ({ adoptImport: mockAdopt }) }))
vi.mock('../../src/core/import/read-file', () => ({ readFileBytes: vi.fn(async () => new Uint8Array([0, 0, 0, 0])) }))
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>()
  return { ...actual, useNavigate: () => mockNavigate, useLocation: () => ({ search: '' }) }
})

describe('UnifiedImportEntry', () => {
  test('exposes one accessible file picker for CSV and XLSX', () => {
    render(<MemoryRouter><UnifiedImportEntry /></MemoryRouter>)
    expect(screen.getByRole('button', { name: 'Import' })).toBeTruthy()
    expect(screen.getByLabelText('Choose a CSV or Excel workbook').getAttribute('accept')).toContain('.csv')
    expect(screen.getByLabelText('Choose a CSV or Excel workbook').getAttribute('accept')).toContain('.xlsx')
  })
  test('rejects unsupported file types with an accessible message', async () => {
    render(<MemoryRouter><UnifiedImportEntry /></MemoryRouter>)
    const file = new File([new Uint8Array([0, 0, 0, 0])], 'bad.bin', { type: 'application/octet-stream' })
    fireEvent.change(screen.getByLabelText('Choose a CSV or Excel workbook'), { target: { files: [file] } })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Unsupported file type'))
  })
})
