// @vitest-environment jsdom

import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { MainThreadEngine } from '../../src/compute/MainThreadEngine'
import type {
  AnalyzeExportInput,
  ApplyInput,
  CommitStagedInput,
  ComputeEngine,
  ExportCsvInput,
  ImportInput,
  PreviewInput,
  ProjectReplayInput,
} from '../../src/compute/compute-engine'
import type {
  ExportAnalysisResult,
  ExportFileResult,
  ExportSummary,
} from '../../src/core/export/result'
import type { ApplyOperationsResult } from '../../src/core/operations/types'
import type { Operation } from '../../src/core/schemas/operations'
import type { ImportResult } from '../../src/core/types'
import { CleaningSessionProvider } from '../../src/ui/cleaning-session'
import { useCleaningSession, type CleaningSessionValue } from '../../src/ui/cleaning-session-context'
import { ComputeEngineContext, useComputeEngine } from '../../src/ui/compute/compute-engine-context'
import {
  useExportAnalysis,
  type ExportAnalysisState,
} from '../../src/ui/export/use-export-analysis'
import { ImportSessionProvider } from '../../src/ui/import-session'
import { useImportSession, type ImportSessionValue } from '../../src/ui/import-session-context'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

const TRIM_ALL: Operation = { type: 'trim', scope: { kind: 'all' } }

const EXPORT_OPTIONS = { bom: false, newline: 'crlf', mitigateFormulaLike: false } as const

function summaryOf(rowCount: number, columnCount: number): ExportSummary {
  return {
    rowCount,
    columnCount,
    headerNotes: { emptyHeaderCount: 0, duplicateHeaderCount: 0, generatedHeaderCount: 0 },
    formula: {
      flaggedCellCount: 0,
      flaggedHeaderCount: 0,
      flaggedColumnIds: [],
      examples: [],
    },
  }
}

class CountingEngine implements ComputeEngine {
  readonly delegate = new MainThreadEngine()
  analyzeCalls = 0
  analyzeInputs: AnalyzeExportInput[] = []
  exportCalls: ExportCsvInput[] = []

  import(input: ImportInput): Promise<ImportResult> {
    return this.delegate.import(input)
  }

  apply(input: ApplyInput): Promise<ApplyOperationsResult> {
    return this.delegate.apply(input)
  }

  preview(input: PreviewInput) {
    return this.delegate.preview(input)
  }

  analyzeExport(input: AnalyzeExportInput): Promise<ExportAnalysisResult> {
    this.analyzeCalls += 1
    this.analyzeInputs.push(input)
    return this.delegate.analyzeExport(input)
  }

  exportCsv(input: ExportCsvInput): Promise<ExportFileResult> {
    this.exportCalls.push(input)
    return this.delegate.exportCsv(input)
  }

  stageImport(input: ImportInput): Promise<ImportResult> {
    return this.delegate.stageImport(input)
  }

  projectReplay(input: ProjectReplayInput): Promise<ApplyOperationsResult> {
    return this.delegate.projectReplay(input)
  }

  commitStaged(input: CommitStagedInput): Promise<void> {
    return this.delegate.commitStaged(input)
  }

  discardStaged(): Promise<void> {
    return this.delegate.discardStaged()
  }
}

interface PendingAnalysis {
  input: AnalyzeExportInput
  resolve: (result: ExportAnalysisResult) => void
  reject: (error: unknown) => void
}

/** A fake worker-style engine: every analysis waits until the test answers it. */
class ManualEngine extends CountingEngine {
  readonly pendingAnalyses: PendingAnalysis[] = []

  override analyzeExport(input: AnalyzeExportInput): Promise<ExportAnalysisResult> {
    this.analyzeCalls += 1
    this.analyzeInputs.push(input)
    return new Promise<ExportAnalysisResult>((resolve, reject) => {
      this.pendingAnalyses.push({ input, resolve, reject })
    })
  }
}

class FailedAnalysisEngine extends CountingEngine {
  override analyzeExport(input: AnalyzeExportInput): Promise<ExportAnalysisResult> {
    this.analyzeCalls += 1
    this.analyzeInputs.push(input)
    return Promise.resolve({
      ok: false,
      errors: [
        {
          stepIndex: 0,
          code: 'invalid-operation',
          message: 'Step 1: column "missing" with occurrence 1 does not exist.',
        },
      ],
    })
  }
}

class RejectingAnalysisEngine extends CountingEngine {
  override analyzeExport(input: AnalyzeExportInput): Promise<ExportAnalysisResult> {
    this.analyzeCalls += 1
    this.analyzeInputs.push(input)
    return Promise.reject(new Error('The worker stopped unexpectedly.'))
  }
}

interface Harness {
  engine: ComputeEngine
  hook: () => ExportAnalysisState
  imported: () => ImportSessionValue
  cleaning: () => CleaningSessionValue
  openCsv: (text: string, fileName?: string) => Promise<void>
  addStep: (operation: Operation) => Promise<void>
  waitReady: () => Promise<void>
}

function setup(engine: ComputeEngine): Harness {
  let hookValue: ExportAnalysisState | undefined
  let importedValue: ImportSessionValue | undefined
  let cleaningValue: CleaningSessionValue | undefined

  function Probe() {
    const imported = useImportSession()
    const cleaning = useCleaningSession()
    importedValue = imported
    cleaningValue = cleaning
    hookValue = useExportAnalysis(useComputeEngine(), imported, cleaning)
    return null
  }

  render(
    <ComputeEngineContext.Provider value={engine}>
      <ImportSessionProvider>
        <CleaningSessionProvider>
          <Probe />
        </CleaningSessionProvider>
      </ImportSessionProvider>
    </ComputeEngineContext.Provider>,
  )

  const hook = (): ExportAnalysisState => {
    if (hookValue === undefined) throw new Error('probe never rendered')
    return hookValue
  }
  const imported = (): ImportSessionValue => {
    if (importedValue === undefined) throw new Error('probe never rendered')
    return importedValue
  }
  const cleaning = (): CleaningSessionValue => {
    if (cleaningValue === undefined) throw new Error('probe never rendered')
    return cleaningValue
  }

  async function openCsv(text: string, fileName = 'sample.csv'): Promise<void> {
    act(() => {
      imported().openFile(fileName, encode(text))
    })
    await waitFor(
      () => {
        if (imported().result === null || imported().isReading) throw new Error('import still running')
      },
      { timeout: 3_000 },
    )
  }

  async function addStep(operation: Operation): Promise<void> {
    act(() => {
      cleaning().addStep(operation)
    })
    await waitFor(
      () => {
        if (cleaning().result === null || cleaning().isApplying) throw new Error('steps still applying')
      },
      { timeout: 3_000 },
    )
  }

  async function waitReady(): Promise<void> {
    await waitFor(
      () => {
        if (hook().status !== 'ready') throw new Error(`export status is ${hook().status}`)
      },
      { timeout: 3_000 },
    )
  }

  return { engine, hook, imported, cleaning, openCsv, addStep, waitReady }
}

async function resolveAnalysis(
  engine: ManualEngine,
  pending: PendingAnalysis,
): Promise<void> {
  const result = await engine.delegate.analyzeExport(pending.input)
  await act(async () => {
    pending.resolve(result)
  })
}

afterEach(() => {
  cleanup()
})

describe('export analysis hook', () => {
  it('analyzes the working data once the import is ready', async () => {
    const engine = new CountingEngine()
    const harness = setup(engine)

    expect(harness.hook().status).toBe('idle')
    expect(harness.hook().summary).toBeNull()

    await harness.openCsv('id,name\n1, Ada \n2,Grace\n')
    await harness.waitReady()

    expect(engine.analyzeCalls).toBe(1)
    expect(harness.hook().summary?.rowCount).toBe(2)
    expect(harness.hook().summary?.columnCount).toBe(2)
    expect(harness.hook().error).toBeNull()
  })

  it('re-runs the analysis when the steps change', async () => {
    const engine = new CountingEngine()
    const harness = setup(engine)

    await harness.openCsv('id,name\n1, Ada \n2,Grace\n')
    await harness.waitReady()
    expect(engine.analyzeCalls).toBe(1)

    await harness.addStep(TRIM_ALL)
    await harness.waitReady()

    expect(engine.analyzeCalls).toBe(2)
    expect(engine.analyzeInputs[1]?.operations).toEqual([TRIM_ALL])
    expect(harness.hook().summary?.rowCount).toBe(2)
  })

  it('re-runs the analysis when a new file is imported', async () => {
    const engine = new CountingEngine()
    const harness = setup(engine)

    await harness.openCsv('id,name\n1,Ada\n2,Grace\n')
    await harness.waitReady()
    expect(harness.hook().summary?.rowCount).toBe(2)

    await harness.openCsv('id,name\n1,Ada\n', 'second.csv')
    await harness.waitReady()

    expect(engine.analyzeCalls).toBe(2)
    expect(harness.hook().summary?.rowCount).toBe(1)
  })

  it('ignores a stale analysis result that arrives late', async () => {
    const engine = new ManualEngine()
    const harness = setup(engine)

    await harness.openCsv('id,name\n1, Ada \n')
    await waitFor(() => {
      if (engine.pendingAnalyses.length !== 1) throw new Error('first analysis is not waiting')
    })

    await harness.addStep(TRIM_ALL)
    await waitFor(() => {
      if (engine.pendingAnalyses.length !== 2) throw new Error('second analysis is not waiting')
    })

    const first = engine.pendingAnalyses[0]
    const second = engine.pendingAnalyses[1]
    if (first === undefined || second === undefined) throw new Error('missing pending analyses')

    await resolveAnalysis(engine, second)
    await harness.waitReady()
    const current = harness.hook().summary
    expect(current?.rowCount).toBe(1)

    await act(async () => {
      first.resolve({ ok: true, summary: summaryOf(999, 999) })
    })

    expect(harness.hook().summary?.rowCount).toBe(1)
    expect(harness.hook().summary?.columnCount).toBe(2)
  })

  it('does not export while the analysis is still running', async () => {
    const engine = new ManualEngine()
    const harness = setup(engine)

    await harness.openCsv('id,name\n1,Ada\n')
    await waitFor(() => {
      if (engine.pendingAnalyses.length !== 1) throw new Error('analysis is not waiting')
    })
    expect(harness.hook().status).toBe('checking')

    let outcome: ExportFileResult | null = null
    await act(async () => {
      outcome = await harness.hook().runExport(EXPORT_OPTIONS)
    })

    expect(outcome).toBeNull()
    expect(engine.exportCalls).toHaveLength(0)
  })

  it('exports with the analyzed revision and steps', async () => {
    const engine = new CountingEngine()
    const harness = setup(engine)

    await harness.openCsv('id,name\n1, Ada \n2,Grace\n')
    await harness.addStep(TRIM_ALL)
    await harness.waitReady()

    const result = await act(async () => harness.hook().runExport(EXPORT_OPTIONS))
    expect(engine.exportCalls).toHaveLength(1)
    const call = engine.exportCalls[0]
    if (call === undefined) throw new Error('no export request was made')
    expect(call.revision).toBe(harness.imported().importRevision)
    expect(call.operations).toEqual([TRIM_ALL])
    expect(call.options).toEqual(EXPORT_OPTIONS)

    if (result === null || !result.ok) throw new Error('the export did not produce a file')
    expect(result.rowCount).toBe(2)
    expect(result.bytes.byteLength).toBeGreaterThan(0)
  })

  it('discards a stale export and analyzes the changed steps again', async () => {
    const engine = new ManualEngine()
    const harness = setup(engine)

    await harness.openCsv('id,name\n1, Ada \n')
    await waitFor(() => {
      if (engine.pendingAnalyses.length !== 1) throw new Error('first analysis is not waiting')
    })
    const first = engine.pendingAnalyses[0]
    if (first === undefined) throw new Error('missing pending analysis')
    await resolveAnalysis(engine, first)
    await harness.waitReady()

    await harness.addStep(TRIM_ALL)
    await waitFor(() => {
      if (engine.pendingAnalyses.length !== 2) throw new Error('second analysis is not waiting')
    })

    const staleOutcome = await act(async () => harness.hook().runExport(EXPORT_OPTIONS))

    expect(staleOutcome).toBeNull()
    expect(engine.exportCalls).toHaveLength(0)
    expect(harness.hook().status).toBe('checking')
    // The step change already started the replacement analysis; a click must not add another.
    expect(engine.analyzeCalls).toBe(2)

    const second = engine.pendingAnalyses[1]
    if (second === undefined) throw new Error('missing pending analysis')
    await resolveAnalysis(engine, second)
    await harness.waitReady()

    const fresh = await act(async () => harness.hook().runExport(EXPORT_OPTIONS))
    expect(engine.exportCalls).toHaveLength(1)
    expect(engine.exportCalls[0]?.operations).toEqual([TRIM_ALL])
    if (fresh === null || !fresh.ok) throw new Error('the fresh export did not produce a file')
  })

  it('surfaces analyze errors and refuses to export', async () => {
    const engine = new FailedAnalysisEngine()
    const harness = setup(engine)

    await harness.openCsv('id,name\n1,Ada\n')
    await waitFor(() => {
      if (harness.hook().status !== 'error') throw new Error('error not reported')
    })

    expect(harness.hook().summary).toBeNull()
    expect(harness.hook().error).toContain('column "missing" with occurrence 1 does not exist')

    let outcome: ExportFileResult | null = null
    await act(async () => {
      outcome = await harness.hook().runExport(EXPORT_OPTIONS)
    })
    expect(outcome).toBeNull()
    expect(engine.exportCalls).toHaveLength(0)
  })

  it('surfaces a rejected analysis', async () => {
    const engine = new RejectingAnalysisEngine()
    const harness = setup(engine)

    await harness.openCsv('id,name\n1,Ada\n')
    await waitFor(() => {
      if (harness.hook().status !== 'error') throw new Error('error not reported')
    })

    expect(harness.hook().error).toBe('The worker stopped unexpectedly.')
  })

  it('stays idle when there is no working data', async () => {
    const engine = new CountingEngine()
    const harness = setup(engine)

    expect(harness.hook().status).toBe('idle')

    await harness.openCsv('id,name\n1,"unterminated\n')
    await waitFor(() => {
      if (harness.imported().result === null || harness.imported().isReading) {
        throw new Error('import still running')
      }
    })

    expect(harness.hook().status).toBe('idle')
    expect(engine.analyzeCalls).toBe(0)
  })
})
