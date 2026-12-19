// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'

import { DataQualityCentre } from '../../src/ui/clean/DataQualityCentre'
import type { DatasetQualityDimensions } from '../../src/core/shared/quality-metrics'
import type { DatasetViewProfile } from '../../src/core/shared/profile'
import type { DatasetQualityIssueReport } from '../../src/core/shared/quality-issues'
import type { QualityRecommendation } from '../../src/core/shared/recommendations'

const quality: DatasetQualityDimensions = {
  datasetId: 'csv-1', workspace: 'csv', workbookId: null, worksheetId: null, worksheetName: null,
  rowCount: 4, columnCount: 1,
  dimensions: [
    { id: 'completeness', label: 'Completeness', score: 75, numerator: 3, denominator: 4, sampled: false, sampleSize: null, explanation: 'Cells filled.' },
    { id: 'uniqueness', label: 'Uniqueness', score: 100, numerator: 3, denominator: 3, sampled: false, sampleSize: 3, explanation: 'Rows unique.' },
    { id: 'validity', label: 'Validity', score: null, numerator: 0, denominator: 0, sampled: false, sampleSize: null, explanation: 'Unknown.' },
    { id: 'consistency', label: 'Consistency', score: 0, numerator: 0, denominator: 1, sampled: false, sampleSize: null, explanation: 'No declared kind.' },
    { id: 'structural-integrity', label: 'Structural integrity', score: 100, numerator: 4, denominator: 4, sampled: false, sampleSize: null, explanation: 'Rows consistent.' },
  ],
}
const profile: DatasetViewProfile = {
  datasetId: 'csv-1', workspace: 'csv', workbookId: null, worksheetId: null, worksheetName: null,
  rowCount: 4, columnCount: 1, sampleLimit: 5000,
  columns: [{ columnId: 'c1', displayName: 'Name', declaredKind: 'text', declaredKindSource: 'unspecified', inferredKind: 'categorical', inferenceConfidence: 0.5, rowCount: 4, nonEmptyCount: 3, emptyCount: 1, distinctValueCount: 2, distinctCountIsExact: true, sampledRowCount: 3, statistics: { kind: 'categorical', topValues: [{ value: 'A', count: 2 }] } }],
}
const issues: DatasetQualityIssueReport = {
  datasetId: 'csv-1', workspace: 'csv', workbookId: null, worksheetId: null, worksheetName: null,
  rowCount: 4, columnCount: 1, sampledRules: [], truncated: false,
  issues: [{ id: 'missing-1', rule: 'missing-value', severity: 'warning', message: 'Missing Name', explanation: 'Cell is empty.', sampled: false, references: [{ rowIndex: 4, sourceRow: null, columnIndex: 1, columnId: 'c1', columnName: 'Name' }] }],
}

describe('DataQualityCentre', () => {
  test('renders overview, column profile, findings and recommendations', () => {
    render(<DataQualityCentre quality={quality} profile={profile} issues={issues} recommendations={[]} />)
    expect(screen.getByRole('heading', { name: 'Data Quality Centre' })).toBeTruthy()
    expect(screen.getByText('75.0%')).toBeTruthy()
    expect(screen.getByText('categorical')).toBeTruthy()
    expect(screen.getByText('Missing Name')).toBeTruthy()
  })
  test('filters findings and explains empty filter results', () => {
    render(<DataQualityCentre quality={quality} profile={profile} issues={issues} recommendations={[]} />)
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter quality findings' }), { target: { value: 'error' } })
    expect(screen.getByText('No findings match this filter.')).toBeTruthy()
  })
  test('shows before/after preview risks and allows dismissing a suggestion for the current revision', () => {
    const recommendation: QualityRecommendation = {
      id: 'csv-1:r1:duplicate-record:2:c1',
      datasetId: 'csv-1',
      datasetRevision: 1,
      rule: 'duplicate-record',
      operation: 'remove-duplicate-records',
      title: 'Review duplicate records',
      issue: 'Two duplicate rows were found.',
      expectedAffectedRecords: 1,
      risks: ['Repeated transactions may be legitimate.'],
      preview: {
        affectedRows: [2, 4],
        affectedColumns: ['Name'],
        before: { rowCount: 4, issueCount: 1 },
        after: { expectedRowCount: 3, expectedIssueCount: 0 },
        sampleReferences: [{ rowIndex: 4, sourceRow: null, columnIndex: 1, columnId: 'c1', columnName: 'Name' }],
        explanation: 'One repeated row would be removed.',
      },
      status: 'awaiting-approval',
      approvalRequired: true,
    }
    render(<DataQualityCentre quality={quality} profile={profile} issues={issues} recommendations={[recommendation]} />)
    expect(screen.getByText(/Before: 4 rows/)).toBeTruthy()
    expect(screen.getByText(/After: 3 rows estimated/)).toBeTruthy()
    expect(screen.getByText(/Repeated transactions may be legitimate/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss suggestion' }))
    expect(screen.queryByRole('heading', { name: 'Review duplicate records' })).toBeNull()
    expect(screen.getByText('No suggestions are available from the current findings.')).toBeTruthy()
  })

  test('keeps Excel worksheet identity visible in the shared quality centre', () => {
    const excelQuality = { ...quality, workspace: 'excel' as const, workbookId: 'workbook-1', worksheetId: 'sheet-2', worksheetName: 'Customers' }
    const excelProfile = { ...profile, workspace: 'excel' as const, workbookId: 'workbook-1', worksheetId: 'sheet-2', worksheetName: 'Customers' }
    const excelIssues = { ...issues, workspace: 'excel' as const, workbookId: 'workbook-1', worksheetId: 'sheet-2', worksheetName: 'Customers' }
    render(<DataQualityCentre quality={excelQuality} profile={excelProfile} issues={excelIssues} recommendations={[]} />)
    expect(screen.getByText('EXCEL dataset')).toBeTruthy()
    expect(screen.getByText(/Customers/)).toBeTruthy()
  })

  test('shows selected finding details and navigates to the affected row and column', () => {
    const onNavigateToReference = vi.fn()
    render(<DataQualityCentre quality={quality} profile={profile} issues={issues} recommendations={[]} onNavigateToReference={onNavigateToReference} />)
    expect(screen.getByText(/Affected: row 4, Name/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Go to row 4 · Name' }))
    expect(onNavigateToReference).toHaveBeenCalledWith(4, 'c1')
  })
})
