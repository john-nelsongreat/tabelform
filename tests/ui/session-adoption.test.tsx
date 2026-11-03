// @vitest-environment jsdom

import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import type { ApplyInput, ComputeEngine, ImportInput } from '../../src/compute/compute-engine'
import { nextRevision } from '../../src/compute/revisions'
import { importCsv } from '../../src/core/import/import-csv'
import { applyOperations, previewStep } from '../../src/core/operations/applyOperations'
import type { Operation } from '../../src/core/schemas/operations'
import { CleaningSessionProvider, CLEARED_STEPS_NOTICE } from '../../src/ui/cleaning-session'
import {
  useCleaningSession,
  type CleaningSessionValue,
} from '../../src/ui/cleaning-session-context'
import { ComputeEngineContext } from '../../src/ui/compute/compute-engine-context'
import { ImportSessionProvider } from '../../src/ui/import-session'
import { useImportSession, type ImportSessionValue } from '../../src/ui/import-session-context'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

const TRIM_ALL: Operation = { type: 'trim', scope: { kind: 'all' } }

function createEngine(): {
  engine: ComputeEngine
  imports: ImportInput[]
  applies: ApplyInput[]
} {
  const imports: ImportInput[] = []
  const applies: ApplyInput[] = []
  const engine: ComputeEngine = {
    import: (input) => {
      imports.push(input)
      return Promise.resolve(importCsv(input.bytes, input.settings))
    },
    apply: (input) => {
      applies.push(input)
      return Promise.resolve(applyOperations(input.dataset, input.operations))
    },
    preview: (input) => Promise.resolve(previewStep(input.dataset, input.operations, input.candidate)),
    stageImport: () => Promise.reject(new Error('stageImport is not used in this test')),
    projectReplay: () => Promise.reject(new Error('projectReplay is not used in this test')),
    commitStaged: () => Promise.reject(new Error('commitStaged is not used in this test')),
    discardStaged: () => Promise.resolve(),
    analyzeExport: () => Promise.reject(new Error('analyzeExport is not used in this test')),
    exportCsv: () => Promise.reject(new Error('exportCsv is not used in this test')),
  }
  return { engine, imports, applies }
}

function setup() {
  const { engine, imports, applies } = createEngine()
  let importsValue: ImportSessionValue | undefined
  let cleaningValue: CleaningSessionValue | undefined

  function ImportProbe() {
    importsValue = useImportSession()
    return null
  }

  function CleaningProbe() {
    cleaningValue = useCleaningSession()
    return null
  }

  render(
    <ComputeEngineContext.Provider value={engine}>
      <ImportSessionProvider>
        <CleaningSessionProvider>
          <ImportProbe />
          <CleaningProbe />
        </CleaningSessionProvider>
      </ImportSessionProvider>
    </ComputeEngineContext.Provider>,
  )

  const importSession = (): ImportSessionValue => {
    if (importsValue === undefined) throw new Error('the import probe never rendered')
    return importsValue
  }
  const cleaningSession = (): CleaningSessionValue => {
    if (cleaningValue === undefined) throw new Error('the cleaning probe never rendered')
    return cleaningValue
  }

  return { imports, applies, importSession, cleaningSession }
}

function okImport(text: string) {
  const bytes = encode(text)
  const result = importCsv(bytes, {})
  if (!result.ok) throw new Error('the test fixture failed to import')
  return { bytes, result }
}

afterEach(cleanup)

describe('session adoption', () => {
  it('installs an adopted import without importing it again', async () => {
    const harness = setup()
    const { bytes, result } = okImport('id,name\n1,Ada\n')
    const revision = nextRevision()

    act(() => {
      harness.importSession().adoptImport({
        fileName: 'customers.csv',
        bytes,
        sizeBytes: bytes.byteLength,
        settings: { delimiter: 'auto', encoding: 'utf-8', headerRecordIndex: 1 },
        result,
        revision,
      })
    })

    await waitFor(() => expect(harness.importSession().result).toBe(result))

    expect(harness.imports).toHaveLength(0)
    expect(harness.importSession().fileName).toBe('customers.csv')
    expect(harness.importSession().sizeBytes).toBe(bytes.byteLength)
    expect(harness.importSession().settings).toEqual({
      delimiter: 'auto',
      encoding: 'utf-8',
      headerRecordIndex: 1,
    })
    expect(harness.importSession().importRevision).toBe(revision)
    expect(harness.importSession().isReading).toBe(false)
    expect(harness.importSession().engineError).toBeNull()
  })

  it('applies adopted steps once, without a clearing notice', async () => {
    const harness = setup()
    const { bytes, result } = okImport('id,name\n 1 , Ada \n')
    const revision = nextRevision()

    act(() => {
      harness.importSession().adoptImport({
        fileName: 'customers.csv',
        bytes,
        sizeBytes: bytes.byteLength,
        settings: { delimiter: 'auto', encoding: 'utf-8', headerRecordIndex: 1 },
        result,
        revision,
      })
      harness.cleaningSession().adoptSteps([TRIM_ALL], revision)
    })

    await waitFor(() => {
      if (harness.cleaningSession().result === null) throw new Error('the apply is still running')
    })

    expect(harness.applies).toHaveLength(1)
    const call = harness.applies[0]
    if (call === undefined) throw new Error('the engine never received an apply')
    expect(call.revision).toBe(revision)
    expect(call.dataset).toBe(result.dataset)
    expect(call.operations).toEqual([TRIM_ALL])

    expect(harness.cleaningSession().operations).toEqual([TRIM_ALL])
    expect(harness.cleaningSession().clearedNotice).toBeNull()
    const applied = harness.cleaningSession().result
    if (applied === null || !applied.ok) throw new Error('the applied result is missing')
    expect(applied.dataset.rows).toEqual([['1', 'Ada']])
    expect(applied.steps).toHaveLength(1)
  })

  it('still clears adopted steps with a notice when the user imports a new file', async () => {
    const harness = setup()
    const { bytes, result } = okImport('id,name\n1,Ada\n')
    const revision = nextRevision()

    act(() => {
      harness.importSession().adoptImport({
        fileName: 'customers.csv',
        bytes,
        sizeBytes: bytes.byteLength,
        settings: { delimiter: 'auto', encoding: 'utf-8', headerRecordIndex: 1 },
        result,
        revision,
      })
      harness.cleaningSession().adoptSteps([TRIM_ALL], revision)
    })
    await waitFor(() => {
      if (harness.cleaningSession().result === null) throw new Error('the apply is still running')
    })

    act(() => {
      harness.importSession().openFile('next.csv', encode('id\n1\n'))
    })
    await waitFor(() => {
      const session = harness.importSession()
      if (session.isReading || session.result === null) throw new Error('the new import is running')
    })

    expect(harness.imports).toHaveLength(1)
    const firstImport = harness.imports[0]
    if (firstImport === undefined) throw new Error('the engine never received an import')
    expect(firstImport.revision).toBeGreaterThan(revision)

    expect(harness.cleaningSession().operations).toEqual([])
    expect(harness.cleaningSession().clearedNotice).toBe(CLEARED_STEPS_NOTICE)
    expect(harness.applies).toHaveLength(1)
  })
})
