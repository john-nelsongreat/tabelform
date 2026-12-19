import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { ComputeEngine } from '../../compute/compute-engine'
import type { ExportFileResult, ExportSummary } from '../../core/export/result'
import type { SerializeOptions } from '../../core/export/serialize'
import type { OperationError } from '../../core/operations/types'
import type { Operation } from '../../core/schemas/operations'
import type { Dataset } from '../../core/types'
import type { CleaningSessionValue } from '../cleaning-session-context'
import type { ImportSessionValue } from '../import-session-context'

export type ExportAnalysisStatus = 'idle' | 'checking' | 'ready' | 'error'

export interface ExportAnalysisState {
  status: ExportAnalysisStatus
  summary: ExportSummary | null
  error: string | null
  /**
   * Serializes the file only when the stored analysis still belongs to the current revision
   * and steps; otherwise returns null and asks for a fresh analysis.
   */
  runExport: (options: SerializeOptions) => Promise<ExportFileResult | null>
}

interface AnalysisEntry {
  revision: number
  key: string
  operations: Operation[]
  summary: ExportSummary | null
  error: string | null
}

interface AnalysisRequest {
  revision: number
  dataset: Dataset
  operations: Operation[]
}

function operationsKey(operations: Operation[]): string {
  return JSON.stringify(operations)
}

function describeErrors(errors: readonly OperationError[]): string {
  return errors.map((error) => error.message).join(' ')
}

export function useExportAnalysis(
  engine: ComputeEngine,
  importSession: ImportSessionValue,
  cleaningSession: CleaningSessionValue,
): ExportAnalysisState {
  const imported =
    importSession.result !== null && importSession.result.ok ? importSession.result.dataset : null
  const working = cleaningSession.result !== null && cleaningSession.result.ok
  const operations = cleaningSession.operations
  const key = useMemo(() => operationsKey(operations), [operations])
  const revision = importSession.importRevision

  const [entry, setEntry] = useState<AnalysisEntry | null>(null)
  const tokenRef = useRef(0)

  const startAnalysis = useCallback(
    (request: AnalysisRequest, requestKey: string): number => {
      tokenRef.current += 1
      const token = tokenRef.current
      const finish = (next: AnalysisEntry): void => {
        if (tokenRef.current !== token) return
        setEntry(next)
      }
      void engine
        .analyzeExport({
          revision: request.revision,
          dataset: request.dataset,
          operations: request.operations,
        })
        .then(
          (result) => {
            finish(
              result.ok
                ? {
                    revision: request.revision,
                    key: requestKey,
                    operations: request.operations,
                    summary: result.summary,
                    error: null,
                  }
                : {
                    revision: request.revision,
                    key: requestKey,
                    operations: request.operations,
                    summary: null,
                    error: describeErrors(result.errors),
                  },
            )
          },
          (error: unknown) => {
            finish({
              revision: request.revision,
              key: requestKey,
              operations: request.operations,
              summary: null,
              error: error instanceof Error ? error.message : String(error),
            })
          },
        )
      return token
    },
    [engine],
  )

  const request = useMemo<AnalysisRequest | null>(
    () => (imported !== null && working ? { revision, dataset: imported, operations } : null),
    [imported, working, revision, operations],
  )

  useEffect(() => {
    if (request === null) {
      tokenRef.current += 1
      return
    }
    const token = startAnalysis(request, key)
    return () => {
      if (tokenRef.current === token) tokenRef.current += 1
    }
  }, [request, key, startAnalysis])

  const matches = entry !== null && entry.revision === revision && entry.key === key
  const failed = request !== null && matches && entry !== null && entry.error !== null
  const ready = request !== null && matches && entry !== null && entry.error === null
  const status: ExportAnalysisStatus =
    request === null ? 'idle' : failed ? 'error' : ready ? 'ready' : 'checking'
  const summary = ready && entry !== null ? entry.summary : null
  const error = failed && entry !== null ? entry.error : null

  const runExport = useCallback(
    async (options: SerializeOptions): Promise<ExportFileResult | null> => {
      if (request === null || entry === null) return null
      if (entry.revision !== request.revision || entry.key !== key) return null
      if (entry.error !== null) return null
      return engine.exportCsv({
        revision: entry.revision,
        dataset: request.dataset,
        operations: entry.operations,
        options,
      })
    },
    [engine, entry, key, request],
  )

  return useMemo(
    () => ({ status, summary, error, runExport }),
    [status, summary, error, runExport],
  )
}
