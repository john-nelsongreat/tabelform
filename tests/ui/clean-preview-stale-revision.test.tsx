// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'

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
import { MainThreadEngine } from '../../src/compute/MainThreadEngine'
import type { ExportAnalysisResult, ExportFileResult } from '../../src/core/export/result'
import type { ApplyOperationsResult, PreviewStepResult } from '../../src/core/operations/types'
import type { ImportResult } from '../../src/core/types'
import { CLEARED_STEPS_NOTICE } from '../../src/ui/cleaning-session'
import { CleanPage } from '../../src/ui/CleanPage'
import { CleaningSessionProvider } from '../../src/ui/cleaning-session'
import { useCleaningSession, type CleaningSessionValue } from '../../src/ui/cleaning-session-context'
import { ComputeEngineProvider } from '../../src/ui/compute/ComputeEngineProvider'
import { ImportSessionProvider } from '../../src/ui/import-session'
import { useImportSession, type ImportSessionValue } from '../../src/ui/import-session-context'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

const STEP_HEADING = 'Step 1: Trim whitespace (all columns)'
const PREVIEW_HEADING = 'Preview: Trim whitespace (all columns)'
const FIRST_CSV = 'id,name\n 1 , Ada \n2, Bob \n'
const SECOND_CSV = 'id,name\n3, Zoe \n'

/**
 * A preview the test settles by hand. The engine deliberately has no `previewNow`, so the provider
 * must take its asynchronous branch and a completion can then land after a newer import.
 */
class HeldPreviewEngine implements ComputeEngine {
  private readonly inner = new MainThreadEngine()
  readonly pending: PreviewInput[] = []
  private readonly resolvers: ((result: PreviewStepResult) => void)[] = []

  import(input: ImportInput): Promise<ImportResult> {
    return this.inner.import(input)
  }

  apply(input: ApplyInput): Promise<ApplyOperationsResult> {
    return this.inner.apply(input)
  }

  preview(input: PreviewInput): Promise<PreviewStepResult> {
    return new Promise((resolve) => {
      this.pending.push(input)
      this.resolvers.push(resolve)
    })
  }

  /** Settles the nth preview with the report the real engine produces for the same input. */
  settle(index: number): void {
    const input = this.pending[index]
    const resolve = this.resolvers[index]
    if (input === undefined || resolve === undefined) {
      throw new Error(`preview ${index} was never requested`)
    }
    resolve(this.inner.previewNow(input))
  }

  analyzeExport(input: AnalyzeExportInput): Promise<ExportAnalysisResult> {
    return this.inner.analyzeExport(input)
  }

  exportCsv(input: ExportCsvInput): Promise<ExportFileResult> {
    return this.inner.exportCsv(input)
  }

  stageImport(input: ImportInput): Promise<ImportResult> {
    return this.inner.stageImport(input)
  }

  projectReplay(input: ProjectReplayInput): Promise<ApplyOperationsResult> {
    return this.inner.projectReplay(input)
  }

  commitStaged(input: CommitStagedInput): Promise<void> {
    return this.inner.commitStaged(input)
  }

  discardStaged(): Promise<void> {
    return this.inner.discardStaged()
  }
}

function setup() {
  const engine = new HeldPreviewEngine()
  let importSession: ImportSessionValue | undefined
  let cleaningSession: CleaningSessionValue | undefined

  function Probe() {
    importSession = useImportSession()
    cleaningSession = useCleaningSession()
    return null
  }

  render(
    <MemoryRouter initialEntries={['/clean']}>
      <ComputeEngineProvider engine={engine}>
        <ImportSessionProvider>
          <CleaningSessionProvider>
            <Routes>
              <Route path="/clean" element={<CleanPage />} />
              <Route path="/import" element={<p>Import screen</p>} />
            </Routes>
            <Probe />
          </CleaningSessionProvider>
        </ImportSessionProvider>
      </ComputeEngineProvider>
    </MemoryRouter>,
  )

  const imported = (): ImportSessionValue => {
    if (importSession === undefined) throw new Error('probe never rendered')
    return importSession
  }
  const cleaning = (): CleaningSessionValue => {
    if (cleaningSession === undefined) throw new Error('probe never rendered')
    return cleaningSession
  }

  async function openCsv(text: string, fileName: string): Promise<void> {
    act(() => {
      imported().openFile(fileName, encode(text))
    })
    await waitFor(() => {
      if (imported().result === null || imported().isReading) throw new Error('import still running')
    })
  }

  async function waitForApply(): Promise<void> {
    await waitFor(() => {
      if (cleaning().result === null || cleaning().isApplying) throw new Error('steps still applying')
    })
  }

  return {
    engine,
    cleaning,
    openCsv,
    clickPreview(): void {
      fireEvent.click(screen.getByRole('button', { name: 'Preview effect' }))
    },
    async settlePreview(index: number): Promise<void> {
      await act(async () => {
        engine.settle(index)
        await Promise.resolve()
      })
    },
    async addTrimStep(): Promise<void> {
      fireEvent.click(screen.getByRole('button', { name: 'Add step' }))
      await waitForApply()
    },
  }
}

afterEach(() => {
  cleanup()
})

describe('a preview that lands after the data changed', () => {
  it('keeps the steps of the newer import when an older preview completes', async () => {
    const harness = setup()
    expect('previewNow' in harness.engine).toBe(false)

    await harness.openCsv(FIRST_CSV, 'first.csv')
    await harness.addTrimStep()
    harness.clickPreview()

    await harness.openCsv(SECOND_CSV, 'second.csv')
    expect(screen.getByText(CLEARED_STEPS_NOTICE)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    await harness.addTrimStep()
    expect(screen.getByText(STEP_HEADING)).toBeInTheDocument()

    await harness.settlePreview(0)

    expect(screen.getByText(STEP_HEADING)).toBeInTheDocument()
    expect(harness.cleaning().operations).toHaveLength(1)
    expect(screen.queryByText(CLEARED_STEPS_NOTICE)).toBeNull()
  })

  it('ignores a completion whose preview id is not the current one', async () => {
    const harness = setup()
    await harness.openCsv(FIRST_CSV, 'first.csv')
    await harness.addTrimStep()
    harness.clickPreview()
    harness.clickPreview()
    expect(harness.engine.pending).toHaveLength(2)

    await harness.settlePreview(0)

    expect(screen.queryByRole('heading', { name: PREVIEW_HEADING })).toBeNull()
    expect(harness.cleaning().operations).toHaveLength(1)

    await harness.settlePreview(1)

    expect(screen.getByRole('heading', { name: PREVIEW_HEADING })).toBeInTheDocument()
  })

  it('still shows the preview of the current import', async () => {
    const harness = setup()
    await harness.openCsv(FIRST_CSV, 'first.csv')
    harness.clickPreview()
    expect(harness.engine.pending).toHaveLength(1)

    await harness.settlePreview(0)

    expect(screen.getByRole('heading', { name: PREVIEW_HEADING })).toBeInTheDocument()
    expect(harness.cleaning().operations).toHaveLength(0)
  })
})
