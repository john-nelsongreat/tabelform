import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import { columnDisplayNames } from '../../core/import/dataset'
import type { ColumnRef, Operation } from '../../core/schemas/operations'
import type { Column, DatasetView } from '../../core/types'
import { sharedDatasetViewFromCsv } from '../../core/shared/dataset-view'
import { measureDatasetQualityDimensions } from '../../core/shared/quality-metrics'
import { profileDatasetView } from '../../core/shared/profile'
import { detectDatasetQualityIssues } from '../../core/shared/quality-issues'
import { buildQualityRecommendations } from '../../core/shared/recommendations'
import { useCleaningSession } from '../cleaning-session-context'
import { ExportPanel } from '../export/ExportPanel'
import { useImportSession } from '../import-session-context'
import { ALERT_CARD, LINK, PROSE, PROSE_SMALL, WARNING_CARD } from '../styles'
import { DataPanel, type TableView } from './DataPanel'
import { SampleDataBlock } from '../sample-data'
import { DataQualityCentre } from './DataQualityCentre'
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
import { AdvancedOperationsPanel } from './AdvancedOperationsPanel'
import { PreviewPanel } from './PreviewPanel'
import { StepsPanel } from './StepsPanel'
import { VersionSavePanel } from './VersionSavePanel'
import { UnifiedImportEntry } from './UnifiedImportEntry'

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
  const navigate = useNavigate()
  const { fileName, result: importResult, isReading, importRevision } = useImportSession()
  const {
    operations,
    result,
    isApplying,
    preview,
    previewErrors,
    engineError,
    addStep,
    removeStep,
    clearSteps,
    showPreview,
    cancelPreview,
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
  const [qualityFocus, setQualityFocus] = useState<{ revision: number; rowIndex: number | null; columnId: string | null }>({ revision: -1, rowIndex: null, columnId: null })
  const [showHidden, setShowHidden] = useState(false)
  const [confirmRemoveAll, setConfirmRemoveAll] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [formRevision, setFormRevision] = useState(0)
  const [previewedAtRevision, setPreviewedAtRevision] = useState<number | null>(null)

  const imported = importResult !== null && importResult.ok ? importResult.dataset : null
  const warnings = importResult !== null && importResult.ok ? importResult.warnings : []

  const qualityBundle = useMemo(() => {
    if (imported === null) return null
    const columns = columnDisplayNames(imported.columns)
    const view: DatasetView = {
      id: `csv-dataset-${importRevision}`,
      columns,
      rows: imported.rows,
      kinds: imported.columns.map((column) => ({
        columnId: column.id,
        kind: 'text' as const,
        source: 'unspecified' as const,
        unparsedCount: 0,
        sampleUnparsed: [],
      })),
      rowCount: imported.rows.length,
      provenance: { workspace: 'csv', fileName: fileName || 'dataset.csv', revision: Math.max(1, importRevision) },
    }
    const shared = sharedDatasetViewFromCsv(view)
    const quality = measureDatasetQualityDimensions(shared)
    const profile = profileDatasetView(shared)
    const issues = detectDatasetQualityIssues(shared)
    if (!quality.ok || !profile.ok || !issues.ok) return null
    const recommendations = buildQualityRecommendations(issues.report, Math.max(1, importRevision))
    return { quality: quality.quality, profile: profile.profile, issues: issues.report, recommendations: recommendations.recommendations }
  }, [fileName, importRevision, imported])

  const workspaceColumns = result !== null && result.ok ? result.dataset.columns : (imported?.columns ?? [])
  const workspaceDisplayNames = columnDisplayNames(workspaceColumns)
  const displayById = new Map(
    workspaceColumns.map((column, index) => [column.id, workspaceDisplayNames[index] ?? column.name]),
  )

  if (imported === null) {
    return (
      <section className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight text-ink">
            Cleaning workspace
          </h1>
          <Link to="/append" className={LINK}>Append datasets</Link>
          <Link to="/join" className={LINK}>Join datasets</Link>
          <Link to="/merge" className={LINK}>Merge datasets</Link>
          <UnifiedImportEntry />
        </div>
        <p
          role="status"
          aria-label="File reading status"
          className={isReading ? 'text-sm font-medium text-ink' : 'sr-only'}
        >
          {isReading ? 'Reading the file…' : ''}
        </p>
        <p className={PROSE}>
          No data is imported yet. Use Import above to choose a CSV file or Excel workbook, then build cleaning steps here.
        </p>
        <p className={PROSE_SMALL}>
          This screen works on the dataset loaded in this browser session. You can import a CSV or Excel workbook, or replay a saved recipe.
        </p>
        <SampleDataBlock onOpened={() => navigate('/import?unified=1')} />
        {importResult !== null && !importResult.ok && (
          <p className="text-sm text-danger">
            The last import failed. Check the import screen for the exact error.
          </p>
        )}
        <p>
          <Link
            to="/recipes"
            className={LINK}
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

  const workspaceAnnouncement = isApplying ? 'Applying steps…' : (statusMessage ?? '')

  return (
    <div className="flex flex-col gap-[var(--cs-gap-panel)] wide:grid wide:grid-cols-[65fr_35fr] wide:grid-rows-[auto_minmax(0,1fr)] wide:items-start wide:gap-[var(--cs-gap-panel)]">
      {/* The notices block spans both grid columns, so every row template below it stays intact. */}
      <div className="flex flex-col gap-4 wide:col-span-2">
        <section className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-2">
            <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight text-ink">
              Cleaning workspace
            </h1>
            <Link to="/append" className={LINK}>Append datasets</Link>
            <Link to="/join" className={LINK}>Join datasets</Link>
            <Link to="/merge" className={LINK}>Merge datasets</Link>
            <p className={PROSE}>
            <span className="font-medium text-ink">{fileName}</span> — {summary};{' '}
            {plural(operations.length, 'step')}.
          </p>
          <p className="text-sm">
            <Link
              to="/recipes"
              className={LINK}
            >
              Saved recipes
            </Link>
            </p>
          </div>
          <UnifiedImportEntry />
        </section>

        <p
          role="status"
          aria-label="Cleaning steps status"
          className={workspaceAnnouncement === '' ? 'sr-only' : 'text-sm font-medium text-ink'}
        >
          {workspaceAnnouncement}
        </p>
        {applyErrors.length > 0 && (
          <section
            role="alert"
            aria-labelledby="apply-error-heading"
            className={ALERT_CARD}
          >
            <h2 id="apply-error-heading" className="text-lg font-semibold text-danger">
              The cleaning steps could not be applied.
            </h2>
            <ul className="mt-1 flex flex-col gap-1 text-sm text-danger">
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
            className={ALERT_CARD}
          >
            <h2 id="engine-error-heading" className="text-lg font-semibold text-danger">
              The cleaning steps could not be applied.
            </h2>
            <p className="mt-1 text-sm text-danger">{engineError}</p>
          </section>
        )}

        {qualityBundle !== null && (
          <DataQualityCentre
            quality={qualityBundle.quality}
            profile={qualityBundle.profile}
            issues={qualityBundle.issues}
            recommendations={qualityBundle.recommendations}
            onNavigateToReference={(rowIndex, columnId) => {
              setView('imported')
              setQualityFocus({ revision: importRevision, rowIndex, columnId })
            }}
          />
        )}

        {warnings.length > 0 && (
          <section
            aria-labelledby="import-warnings-heading"
            className={`flex flex-col gap-2 ${WARNING_CARD}`}
          >
            <h2 id="import-warnings-heading" className="text-lg font-semibold text-warning">
              Import warnings
            </h2>
            <p className="text-sm text-warning">
              Record numbers refer to the imported file. They never change when rows are removed.
            </p>
            <ul className="flex flex-col gap-1 text-sm text-warning">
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

      </div>

      <div
        role="region"
        aria-label="Cleaning controls"
        tabIndex={0}
        className="flex min-w-0 flex-col gap-4 wide:col-start-2 wide:row-start-2 wide:max-h-[calc(100dvh_-_8.75rem)] wide:overflow-y-auto"
      >
        <OperationBuilder
          columns={workspaceColumns}
          displayNames={workspaceDisplayNames}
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

        <AdvancedOperationsPanel
          columns={workspaceColumns}
          displayNames={workspaceDisplayNames}
          onFormChange={markFormChanged}
          onPreview={(operation) => {
            showPreview(operation)
            setPreviewedAtRevision(formRevision)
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

        <VersionSavePanel />

        <ExportPanel />
      </div>

      <div
        role="region"
        aria-label="Data table"
        tabIndex={0}
        className="flex min-w-0 flex-col gap-4 wide:col-start-1 wide:row-start-2 wide:max-h-[calc(100dvh_-_8.75rem)] wide:overflow-y-auto"
      >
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
          focusRowIndex={qualityFocus.revision === importRevision ? qualityFocus.rowIndex : null}
          focusColumnId={qualityFocus.revision === importRevision ? qualityFocus.columnId : null}
        />
      </div>
    </div>
  )
}
