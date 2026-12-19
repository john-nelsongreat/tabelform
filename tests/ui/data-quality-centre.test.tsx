// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'

import { DataQualityCentre } from '../../src/ui/clean/DataQualityCentre'
import type { DatasetQualityDimensions } from '../../src/core/shared/quality-metrics'
import type { DatasetViewProfile } from '../../src/core/shared/profile'
import type { DatasetQualityIssueReport } from '../../src/core/shared/quality-issues'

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
  test('shows selected finding details and source references', () => {
    render(<DataQualityCentre quality={quality} profile={profile} issues={issues} recommendations={[]} />)
    expect(screen.getByText(/Affected: row 4, Name/)).toBeTruthy()
  })
})
