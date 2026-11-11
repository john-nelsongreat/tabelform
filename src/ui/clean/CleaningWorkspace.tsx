import { useState } from 'react'
import { Link } from 'react-router-dom'

import { columnDisplayNames } from '../../core/import/dataset'
import type { ColumnRef, Operation } from '../../core/schemas/operations'
import type { Column } from '../../core/types'
import { useCleaningSession } from '../cleaning-session-context'
import { ExportPanel } from '../export/ExportPanel'
import { useImportSession } from '../import-session-context'
import { ClearedNotice } from './ClearedNotice'
import { DataPanel, type TableView } from './DataPanel'
import {
  describeOperation,
  plural,
  warningIndexes,
  type DuplicateKeysChoice,
  type KeepChoice,
  type MissingActionChoice,
  type MissingMatchChoice,
  type OperationChoice,
  type TrimScopeChoice,
} from './descriptions'
import { OperationBuilder } from './OperationBuilder'
import { PreviewPanel } from './PreviewPanel'
import { StepsPanel } from './StepsPanel'

function columnRefs(columns: readonly Column[]): ColumnRef[] {
  return columns.map((column) => ({ name: column.name, occurrence: column.occurrence }))
}

function toggled(ids: readonly string[], id: string, checked: boolean): string[] {
  return checked ? [...ids, id] : ids.filter((existing) => existing !== id)
}

function selectable(columns: readonly Column[], ids: readonly string[]): Column[] {
  return columns.filter(
    (column) => ids.includes(column.id) && column.name !== '' && !column.synthetic,
  )
}

export function CleaningWorkspace() {
  const { fileName, result: importResult, isReading } = useImportSession()
  const {
    operations,
    result,
    isApplying,
    preview,
    previewErrors,
    clearedNotice,
    engineError,
    addStep,
    removeStep,
    clearSteps,
    showPreview,
    cancelPreview,
    dismissNotice,
  } = useCleaningSession()

  const [choice, setChoice] = useState<OperationChoice>('trim')
  const [trimScope, setTrimScope] = useState<TrimScopeChoice>('all')
  const [trimColumnIds, setTrimColumnIds] = useState<string[]>([])
  const [duplicateKeys, setDuplicateKeys] = useState<DuplicateKeysChoice>('all')
  const [duplicateKeyIds, setDuplicateKeyIds] = useState<string[]>([])
  const [duplicateKeep, setDuplicateKeep] = useState<KeepChoice>('first')
  const [duplicateCaseSensitive, setDuplicateCaseSensitive] = useState(true)
  const [duplicateCompareAfterTrim, setDuplicateCompareAfterTrim] = useState(false)
  const [missingAction, setMissingAction] = useState<MissingActionChoice>('dropRows')
  const [missingColumnIds, setMissingColumnIds] = useState<string[]>([])
  const [missingMatch, setMissingMatch] = useState<MissingMatchChoice>('any')
  const [fillValue, setFillValue] = useState('')
  const [view, setView] = useState<TableView>('imported')
  const [showHidden, setShowHidden] = useState(false)
  const [confirmRemoveAll, setConfirmRemoveAll] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [formRevision, setFormRevision] = useState(0)
  const [previewedAtRevision, setPreviewedAtRevision] = useState<number | null>(null)

  const imported = importResult !== null && importResult.ok ? importResult.dataset : null
  const warnings = importResult !== null && importResult.ok ? importResult.warnings : []

  const displayNames = imported === null ? [] : columnDisplayNames(imported.columns)
  const displayById = new Map(
    imported === null
      ? []
      : imported.columns.map((column, index) => [column.id, displayNames[index] ?? column.name]),
  )

  if (imported === null) {
    return (
      <section className="flex flex-col gap-4">
        <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight text-slate-900">
          Cleaning workspace
        </h1>
        {isReading && (
          <p role="status" className="text-sm font-medium text-slate-700">
            Reading the file…
          </p>
        )}
        {clearedNotice !== null && (
          <ClearedNotice notice={clearedNotice} onDismiss={dismissNotice} />
        )}
        <p className="text-slate-700">
          No data is imported yet. Import a CSV file first, then come back here to build cleaning
          steps.
        </p>
        {importResult !== null && !importResult.ok && (
          <p className="text-sm text-red-800">
            The last import failed. Check the import screen for the exact error.
          </p>
        )}
        <p>
          <Link
            to="/import"
            className="rounded-sm font-medium text-slate-900 underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
          >
            Import a CSV file
          </Link>
        </p>
        <p>
          <Link
            to="/recipes"
            className="rounded-sm font-medium text-slate-900 underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
          >
            Saved recipes
          </Link>
        </p>
      </section>
    )
  }

  const trimSelectedColumns = selectable(imported.columns, trimColumnIds)
  const duplicateSelectedColumns = selectable(imported.columns, duplicateKeyIds)
  const missingSelectedColumns = selectable(imported.columns, missingColumnIds)

  const fillError =
    fillValue.length === 0
      ? 'Enter a value to fill missing cells.'
      : fillValue.length > 1000
        ? 'Use 1000 characters or fewer.'
        : null

  function buildCandidateOperation(): Operation | null {
    if (choice === 'removeEmptyRows') return { type: 'removeEmptyRows' }

    if (choice === 'trim') {
      if (trimScope === 'all') return { type: 'trim', scope: { kind: 'all' } }
      if (trimSelectedColumns.length === 0) return null
      return {
        type: 'trim',
        scope: { kind: 'columns', columns: columnRefs(trimSelectedColumns) },
      }
    }

    if (choice === 'removeDuplicates') {
      const comparison = {
        keep: duplicateKeep,
        caseSensitive: duplicateCaseSensitive,
        compareAfterTrim: duplicateCompareAfterTrim,
      }
      if (duplicateKeys === 'all') {
        return { type: 'removeDuplicates', keys: { kind: 'all' }, ...comparison }
      }
      if (duplicateSelectedColumns.length === 0) return null
      return {
        type: 'removeDuplicates',
        keys: { kind: 'columns', columns: columnRefs(duplicateSelectedColumns) },
        ...comparison,
      }
    }

    if (missingSelectedColumns.length === 0) return null
    const columns = columnRefs(missingSelectedColumns)
    if (missingAction === 'fill') {
      if (fillError !== null) return null
      return { type: 'handleMissingValues', action: { kind: 'fill', columns, value: fillValue } }
    }
    return {
      type: 'handleMissingValues',
      action: { kind: 'dropRows', columns, match: missingMatch },
    }
  }

  const candidateOperation = buildCandidateOperation()
  const isPreviewOutOfDate = preview !== null && previewedAtRevision !== formRevision

  const okResult = result !== null && result.ok ? result : null
  const applyErrors = result !== null && !result.ok ? result.errors : []
  const cleaned = okResult?.dataset ?? null
  const rowSources = okResult?.rowSources ?? []
  const cumulative = okResult?.cumulative
  const tableDataset = view === 'cleaned' && cleaned !== null ? cleaned : imported

  function isCellChanged(rowIndex: number, columnIndex: number): boolean {
    if (cleaned === null) return false
    const source = rowSources[rowIndex]
    const importedRow = source === undefined ? undefined : imported?.rows[source - 1]
    if (importedRow === undefined) return false
    return cleaned.rows[rowIndex]?.[columnIndex] !== importedRow[columnIndex]
  }

  function markFormChanged(): void {
    setFormRevision((current) => current + 1)
  }

  function onPreview(): void {
    if (candidateOperation === null) return
    showPreview(candidateOperation)
    setPreviewedAtRevision(formRevision)
    setStatusMessage(null)
  }

  function onAddStep(): void {
    if (candidateOperation === null || isPreviewOutOfDate) return
    const operation = preview?.operation ?? candidateOperation
    addStep(operation)
    setPreviewedAtRevision(null)
    setStatusMessage(`Added ${describeOperation(operation)} as step ${operations.length + 1}.`)
    setConfirmRemoveAll(false)
  }

  function onRemoveStep(index: number): void {
    removeStep(index)
    setStatusMessage(`Removed step ${index + 1}.`)
    setConfirmRemoveAll(false)
  }

  function onRemoveAll(): void {
    clearSteps()
    setStatusMessage('Removed all steps.')
    setConfirmRemoveAll(false)
  }

  const importedCount = imported.rows.length
  const cleanedCount = cleaned?.rows.length ?? importedCount
  const summary =
    isApplying
      ? `${plural(importedCount, 'row')} imported · applying steps…`
      : applyErrors.length > 0
        ? `${plural(importedCount, 'row')} imported · steps could not be applied`
        : `${plural(importedCount, 'row')} imported → ${plural(cleanedCount, 'row')} now`

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight text-slate-900">
          Cleaning workspace
        </h1>
        <p className="text-slate-700">
          <span className="font-medium text-slate-900">{fileName}</span> — {summary};{' '}
          {plural(operations.length, 'step')}.
        </p>
        <p className="text-sm">
          <Link
            to="/recipes"
            className="rounded-sm font-medium text-slate-900 underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
          >
            Saved recipes
          </Link>
        </p>
      </section>

      {isApplying && (
        <p role="status" className="text-sm font-medium text-slate-700">
          Applying steps…
        </p>
      )}
      {!isApplying && statusMessage !== null && (
        <p role="status" className="text-sm font-medium text-slate-700">
          {statusMessage}
        </p>
      )}
      {clearedNotice !== null && (
        <ClearedNotice notice={clearedNotice} onDismiss={dismissNotice} />
      )}

      {applyErrors.length > 0 && (
        <section
          role="alert"
          aria-labelledby="apply-error-heading"
          className="rounded-lg border border-red-300 bg-red-50 p-4"
        >
          <h2 id="apply-error-heading" className="text-lg font-semibold text-red-800">
            The cleaning steps could not be applied.
          </h2>
          <ul className="mt-1 flex flex-col gap-1 text-sm text-red-900">
            {applyErrors.map((error, index) => (
              <li key={index}>{error.message}</li>
            ))}
          </ul>
        </section>
      )}

      {engineError !== null && (
        <section
          role="alert"
          aria-labelledby="engine-error-heading"
          className="rounded-lg border border-red-300 bg-red-50 p-4"
        >
          <h2 id="engine-error-heading" className="text-lg font-semibold text-red-800">
            The cleaning steps could not be applied.
          </h2>
          <p className="mt-1 text-sm text-red-900">{engineError}</p>
        </section>
      )}

      {warnings.length > 0 && (
        <section
          aria-labelledby="import-warnings-heading"
          className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 p-4"
        >
          <h2 id="import-warnings-heading" className="text-lg font-semibold text-amber-900">
            Import warnings
          </h2>
          <p className="text-sm text-amber-900">
            Record numbers refer to the imported file. They never change when rows are removed.
          </p>
          <ul className="flex flex-col gap-1 text-sm text-amber-900">
            {warnings.map((warning, index) => {
              const indexes = warningIndexes(warning)
              return (
                <li key={index}>
                  <p>{warning.message}</p>
                  {indexes !== null && <p className="text-xs">{indexes}</p>}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <OperationBuilder
        columns={imported.columns}
        displayNames={displayNames}
        choice={choice}
        onChoiceChange={(nextChoice) => {
          setChoice(nextChoice)
          markFormChanged()
        }}
        trimScope={trimScope}
        onTrimScopeChange={(nextScope) => {
          setTrimScope(nextScope)
          markFormChanged()
        }}
        trimColumnIds={trimColumnIds}
        onToggleTrimColumn={(id, checked) => {
          setTrimColumnIds((current) => toggled(current, id, checked))
          markFormChanged()
        }}
        duplicateKeys={duplicateKeys}
        onDuplicateKeysChange={(nextKeys) => {
          setDuplicateKeys(nextKeys)
          markFormChanged()
        }}
        duplicateKeyIds={duplicateKeyIds}
        onToggleDuplicateKey={(id, checked) => {
          setDuplicateKeyIds((current) => toggled(current, id, checked))
          markFormChanged()
        }}
        duplicateKeep={duplicateKeep}
        onDuplicateKeepChange={(nextKeep) => {
          setDuplicateKeep(nextKeep)
          markFormChanged()
        }}
        duplicateCaseSensitive={duplicateCaseSensitive}
        onDuplicateCaseSensitiveChange={(checked) => {
          setDuplicateCaseSensitive(checked)
          markFormChanged()
        }}
        duplicateCompareAfterTrim={duplicateCompareAfterTrim}
        onDuplicateCompareAfterTrimChange={(checked) => {
          setDuplicateCompareAfterTrim(checked)
          markFormChanged()
        }}
        missingAction={missingAction}
        onMissingActionChange={(nextAction) => {
          setMissingAction(nextAction)
          markFormChanged()
        }}
        missingColumnIds={missingColumnIds}
        onToggleMissingColumn={(id, checked) => {
          setMissingColumnIds((current) => toggled(current, id, checked))
          markFormChanged()
        }}
        missingMatch={missingMatch}
        onMissingMatchChange={(nextMatch) => {
          setMissingMatch(nextMatch)
          markFormChanged()
        }}
        fillValue={fillValue}
        onFillValueChange={(value) => {
          setFillValue(value)
          markFormChanged()
        }}
        fillError={fillError}
        canBuild={candidateOperation !== null}
        isPreviewOutOfDate={isPreviewOutOfDate}
        onPreview={onPreview}
        onAddStep={onAddStep}
        onCancel={() => {
          cancelPreview()
          setPreviewedAtRevision(null)
          setStatusMessage(null)
        }}
      />

      <PreviewPanel
        preview={preview}
        previewErrors={previewErrors}
        displayById={displayById}
        isOutOfDate={isPreviewOutOfDate}
      />

      <StepsPanel
        operations={operations}
        reports={okResult?.steps ?? null}
        displayById={displayById}
        confirmRemoveAll={confirmRemoveAll}
        onRemoveStep={onRemoveStep}
        onRequestRemoveAll={() => setConfirmRemoveAll(true)}
        onCancelRemoveAll={() => setConfirmRemoveAll(false)}
        onRemoveAll={onRemoveAll}
      />

      <ExportPanel />

      <DataPanel
        fileName={fileName}
        tableDataset={tableDataset}
        cleaned={cleaned}
        cumulative={cumulative}
        isApplying={isApplying}
        view={view}
        onViewChange={setView}
        showHidden={showHidden}
        onToggleHidden={() => setShowHidden((current) => !current)}
        isCellChanged={isCellChanged}
      />
    </div>
  )
}
