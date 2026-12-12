import { useCallback, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import {
  cleaningOperationLog,
  snapshotImportSettings,
} from '../../core/projects/cleaning-version'
import type { ProjectDatasetVersion } from '../../core/projects/model'
import { useCleaningSession } from '../cleaning-session-context'
import { useComputeEngine } from '../compute/compute-engine-context'
import { useImportSession } from '../import-session-context'
import { useOptionalProjectStore } from './project-store-context'

export interface CleaningVersionTarget {
  projectId: string
  datasetId: string
  versionId: string
}

interface SaveIdentity {
  revision: number
  operationsKey: string
}

interface SavedVersion extends SaveIdentity {
  version: ProjectDatasetVersion
}

interface SaveError extends SaveIdentity {
  message: string
}

export interface CleaningVersionSaveValue {
  /**
   * True when the URL carries project dataset parameters. The panel stays out of ordinary
   * browser-session cleaning, where no project destination exists.
   */
  hasProjectContext: boolean
  target: CleaningVersionTarget | null
  isSaving: boolean
  canSave: boolean
  disabledReason: string | null
  /** Only set while the current data and ordered steps are the ones that were saved. */
  savedVersion: ProjectDatasetVersion | null
  /** Only set while the current data and ordered steps are the ones that failed. */
  error: string | null
  save: () => Promise<void>
}

const MAX_RECORDED_OPERATIONS = 100

function readTarget(params: URLSearchParams): CleaningVersionTarget | null {
  const projectId = params.get('projectId')
  const datasetId = params.get('datasetId')
  const versionId = params.get('versionId')
  if (projectId === null || datasetId === null || versionId === null) return null
  if (projectId === '' || datasetId === '' || versionId === '') return null
  return { projectId, datasetId, versionId }
}

/**
 * Persists an explicitly approved cleaning result. Previewing and editing steps remain
 * session-local; only `save()` writes a version. A synchronous ref blocks overlapping clicks.
 * A stale result is rejected before persistence; after the repository commits, its version
 * pointer is reconciled even if the editing session changes or the workspace unmounts.
 */
export function useCleaningVersionSave(): CleaningVersionSaveValue {
  const engine = useComputeEngine()
  const importSession = useImportSession()
  const cleaningSession = useCleaningSession()
  const projectStore = useOptionalProjectStore()
  const [searchParams, setSearchParams] = useSearchParams()

  const repository = projectStore?.repository ?? null
  const refresh = projectStore?.refresh

  const target = readTarget(searchParams)
  const hasProjectContext =
    searchParams.get('projectId') !== null
    || searchParams.get('datasetId') !== null
    || searchParams.get('versionId') !== null
  const contextIncomplete = hasProjectContext && target === null

  const imported =
    importSession.result !== null && importSession.result.ok ? importSession.result : null
  const applied =
    cleaningSession.result !== null && cleaningSession.result.ok ? cleaningSession.result : null
  const operationsKey = useMemo(
    () => JSON.stringify(cleaningSession.operations),
    [cleaningSession.operations],
  )
  const revision = importSession.importRevision

  const savingRef = useRef(false)
  const [isSaving, setIsSaving] = useState(false)
  const [saved, setSaved] = useState<SavedVersion | null>(null)
  const [failure, setFailure] = useState<SaveError | null>(null)
  // Persist the re-open boundary in the URL, above the import-keyed workspace subtree.
  // A pending write may outlive that subtree when the user replaces the imported file.
  const requiresReopen = searchParams.get('needsReopen') === '1'

  const matchesCurrent = useCallback((identity: SaveIdentity): boolean => {
    return cleaningSession.isCurrentResult(identity.revision, identity.operationsKey)
    // The provider's checker is stable and reads the live session revision and step key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cleaningSession.isCurrentResult])

  const savedVersion =
    saved !== null && saved.revision === revision && saved.operationsKey === operationsKey
      ? saved.version
      : null
  const error =
    failure !== null && failure.revision === revision && failure.operationsKey === operationsKey
      ? failure.message
      : null

  let disabledReason: string | null = null
  if (contextIncomplete) {
    disabledReason = 'This project dataset link is incomplete. Reopen the dataset from its project page.'
  } else if (requiresReopen) {
    disabledReason = 'This version was saved. Reopen the latest version from project history before saving further changes.'
  } else if (repository === null) {
    disabledReason = 'Project storage is unavailable in this browser session.'
  } else if (importSession.engineError !== null) {
    disabledReason = 'The imported file could not be read.'
  } else if (importSession.isReading) {
    disabledReason = 'The imported file is still being read.'
  } else if (importSession.result === null) {
    disabledReason = 'No imported data is available to save.'
  } else if (!importSession.result.ok) {
    disabledReason = 'The last import failed, so there is nothing to save.'
  } else if (cleaningSession.isApplying) {
    disabledReason = 'Wait for the cleaning steps to finish applying.'
  } else if (cleaningSession.engineError !== null) {
    disabledReason = 'The cleaning engine failed, so there is nothing to save.'
  } else if (cleaningSession.result === null) {
    disabledReason = 'The cleaned result is not ready yet.'
  } else if (!cleaningSession.result.ok) {
    disabledReason = 'The cleaning steps could not be applied, so there is nothing to save.'
  } else if (cleaningSession.operations.length === 0) {
    disabledReason = 'Add at least one cleaning step before saving a version.'
  } else if (cleaningSession.operations.length > MAX_RECORDED_OPERATIONS) {
    disabledReason = `A version can record at most ${MAX_RECORDED_OPERATIONS} steps.`
  }

  const canSave =
    hasProjectContext && target !== null && disabledReason === null && !isSaving

  const save = useCallback(async () => {
    if (savingRef.current || requiresReopen) return
    if (target === null || repository === null || imported === null || applied === null) return
    if (
      cleaningSession.isApplying
      || cleaningSession.engineError !== null
      || cleaningSession.operations.length === 0
      || cleaningSession.operations.length > MAX_RECORDED_OPERATIONS
    ) return

    const captured: SaveIdentity = { revision, operationsKey }
    const operations = [...cleaningSession.operations]
    const rowCount = applied.dataset.rows.length
    const columnCount = applied.dataset.columns.length
    let committedVersion: ProjectDatasetVersion | null = null

    savingRef.current = true
    setIsSaving(true)
    setFailure(null)

    try {
      // Serialize through the same engine path as export so worker and main-thread
      // behavior stay identical to the result the user approved.
      const exported = await engine.exportCsv({
        revision,
        dataset: imported.dataset,
        operations,
        options: {
          bom: false,
          newline: 'crlf',
          mitigateFormulaLike: false,
          delimiter: imported.settingsUsed.delimiter,
        },
      })

      // A newer import or step list makes this completion stale; it must not persist
      // a snapshot that claims to represent the current work.
      if (!matchesCurrent(captured)) return

      if (!exported.ok) {
        setFailure({
          ...captured,
          message: exported.errors.map((item) => item.message).join(' ')
            || 'The cleaned result could not be serialized.',
        })
        return
      }

      const payloadBytes = new Uint8Array(exported.bytes.byteLength)
      payloadBytes.set(exported.bytes)
      const payload = new Blob([payloadBytes.buffer], { type: 'text/csv;charset=utf-8' })
      committedVersion = await repository.createDatasetVersion({
        projectId: target.projectId,
        datasetId: target.datasetId,
        parentVersionId: target.versionId,
        payload,
        engine: 'csv',
        importSettings: snapshotImportSettings(imported.settingsUsed),
        rowCount,
        columnCount,
        operationLog: cleaningOperationLog(operations),
      })

      // The transaction has committed. Never discard this version merely because the
      // workspace changed while IndexedDB was completing the write. Update the URL only
      // if it still points at the exact dataset parent used by this transaction; this
      // avoids overwriting navigation to another dataset or a newer version.
      setSearchParams((previous) => {
        if (
          previous.get('projectId') !== target.projectId
          || previous.get('datasetId') !== target.datasetId
          || previous.get('versionId') !== target.versionId
        ) return previous

        const next = new URLSearchParams(previous)
        next.set('versionId', committedVersion!.id)
        next.set('needsReopen', '1')
        return next
      }, { replace: true })

      // The in-memory import remains based on the old parent even after this commit.
      // Do not let another save apply its cumulative operations to that old data while
      // claiming the newly committed snapshot as parent. Reopen the saved version first.
      // A changed session must not receive a success message for work it no longer
      // represents, but the committed version pointer above still has to be reconciled.
      if (matchesCurrent(captured)) {
        setSaved({ ...captured, version: committedVersion })
      }

      // A refresh failure cannot undo an already committed IndexedDB transaction and
      // must not be reported as though the version save itself failed.
      try {
        await refresh?.()
      } catch {
        // The URL now identifies the committed version; a later project reload can refresh it.
      }
    } catch (cause) {
      // Once committed, downstream UI/store failures must never turn success into a
      // misleading "not saved" error. Repository rejection is the only write failure.
      if (committedVersion !== null || !matchesCurrent(captured)) return
      setFailure({
        ...captured,
        message: cause instanceof Error
          ? cause.message
          : 'The cleaned result could not be saved as a new version.',
      })
    } finally {
      savingRef.current = false
      setIsSaving(false)
    }
  }, [
    applied,
    cleaningSession.engineError,
    cleaningSession.isApplying,
    cleaningSession.operations,
    engine,
    imported,
    matchesCurrent,
    operationsKey,
    refresh,
    repository,
    requiresReopen,
    revision,
    setSearchParams,
    target,
  ])

  return {
    hasProjectContext,
    target,
    isSaving,
    canSave,
    disabledReason,
    savedVersion,
    error,
    save,
  }
}
