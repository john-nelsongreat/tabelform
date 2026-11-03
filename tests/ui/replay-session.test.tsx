// @vitest-environment jsdom

import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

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
import type { ComputeRequest, ComputeResponse } from '../../src/compute/protocol'
import { WorkerEngine } from '../../src/compute/WorkerEngine'
import { importCsv } from '../../src/core/import/import-csv'
import { applyOperations } from '../../src/core/operations/applyOperations'
import type { ApplyOperationsResult } from '../../src/core/operations/types'
import type { Operation } from '../../src/core/schemas/operations'
import type { Recipe } from '../../src/core/schemas/recipe'
import type { ImportResult } from '../../src/core/types'
import { handle, initialWorkerState, type WorkerState } from '../../src/worker/handle-message'
import { CleaningSessionProvider } from '../../src/ui/cleaning-session'
import {
  useCleaningSession,
  type CleaningSessionValue,
} from '../../src/ui/cleaning-session-context'
import { ComputeEngineContext } from '../../src/ui/compute/compute-engine-context'
import { ImportSessionProvider } from '../../src/ui/import-session'
import { useImportSession, type ImportSessionValue } from '../../src/ui/import-session-context'
import {
  useReplaySession,
  type ReplaySessionOptions,
  type ReplaySessionValue,
} from '../../src/ui/replay/replay-session'
import { makeRecipe } from './recipe-test-utils'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

const TRIM_ALL: Operation = { type: 'trim', scope: { kind: 'all' } }

const TRIM_NAME: Operation = {
  type: 'trim',
  scope: { kind: 'columns', columns: [{ name: 'name', occurrence: 1 }] },
}

const SOURCE_COLUMNS = [
  { name: 'id', occurrence: 1 },
  { name: 'name', occurrence: 1 },
]

function trimRecipe(overrides: Parameters<typeof makeRecipe>[0] = {}): Recipe {
  return makeRecipe({
    operations: [TRIM_ALL],
    sourceColumns: SOURCE_COLUMNS,
    ...overrides,
  })
}

class CountingEngine implements ComputeEngine {
  readonly delegate = new MainThreadEngine()
  readonly stageImports: ImportInput[] = []
  readonly projections: ProjectReplayInput[] = []
  readonly commits: CommitStagedInput[] = []
  imports = 0
  applies = 0
  discards = 0

  import(input: ImportInput): Promise<ImportResult> {
    this.imports += 1
    return this.delegate.import(input)
  }

  apply(input: ApplyInput): Promise<ApplyOperationsResult> {
    this.applies += 1
    return this.delegate.apply(input)
  }

  preview(input: PreviewInput) {
    return this.delegate.preview(input)
  }

  analyzeExport(input: AnalyzeExportInput) {
    return this.delegate.analyzeExport(input)
  }

  exportCsv(input: ExportCsvInput) {
    return this.delegate.exportCsv(input)
  }

  stageImport(input: ImportInput): Promise<ImportResult> {
    this.stageImports.push(input)
    return this.delegate.stageImport(input)
  }

  projectReplay(input: ProjectReplayInput): Promise<ApplyOperationsResult> {
    this.projections.push(input)
    return this.delegate.projectReplay(input)
  }

  commitStaged(input: CommitStagedInput): Promise<void> {
    this.commits.push(input)
    return this.delegate.commitStaged(input)
  }

  discardStaged(): Promise<void> {
    this.discards += 1
    return this.delegate.discardStaged()
  }
}

class SupersededStageEngine extends CountingEngine {
  rejectNextStage = true

  override stageImport(input: ImportInput): Promise<ImportResult> {
    if (this.rejectNextStage) {
      this.rejectNextStage = false
      this.stageImports.push(input)
      return Promise.reject(new Error('A newer staged import replaced this one.'))
    }
    return super.stageImport(input)
  }
}

interface FakeWorkerOptions {
  autoRespond?: boolean
}

class FakeWorker {
  static instances: FakeWorker[] = []

  onmessage: ((event: MessageEvent<ComputeResponse>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  onmessageerror: ((event: MessageEvent) => void) | null = null
  state: WorkerState = initialWorkerState
  readonly received: ComputeRequest[] = []
  readonly queued: ComputeRequest[] = []
  autoRespond: boolean
  loseProjections = 0
  crashOnProject = false
  terminated = false

  constructor(options: FakeWorkerOptions = {}) {
    this.autoRespond = options.autoRespond ?? true
    FakeWorker.instances.push(this)
  }

  postMessage(message: ComputeRequest): void {
    this.received.push(message)
    if (message.type === 'projectReplay' && this.crashOnProject) {
      this.onerror?.({ message: 'worker crashed' } as ErrorEvent)
      return
    }
    if (message.type === 'projectReplay' && this.loseProjections > 0) {
      this.loseProjections -= 1
      this.state = { ...this.state, staged: null }
      this.onmessage?.({
        data: { id: message.id, type: 'needStagedImport', revision: message.revision },
      } as MessageEvent<ComputeResponse>)
      return
    }
    if (!this.autoRespond) {
      this.queued.push(message)
      return
    }
    this.respond(message)
  }

  respond(message: ComputeRequest): void {
    const outcome = handle(this.state, message)
    this.state = outcome.state
    this.onmessage?.({ data: outcome.response } as MessageEvent<ComputeResponse>)
  }

  flushNext(): boolean {
    const next = this.queued.shift()
    if (next === undefined) return false
    this.respond(next)
    return true
  }

  async flushAll(): Promise<void> {
    for (let round = 0; round < 50; round += 1) {
      while (this.queued.length > 0) {
        this.flushNext()
        await Promise.resolve()
      }
      await new Promise((resolve) => setTimeout(resolve, 0))
      if (this.queued.length === 0) return
    }
  }

  asWorker(): Worker {
    return this as unknown as Worker
  }

  terminate(): void {
    this.terminated = true
  }
}

function workerEngine(fake: FakeWorker): WorkerEngine {
  return new WorkerEngine({ createWorker: () => fake.asWorker() })
}

interface Harness {
  session: () => ReplaySessionValue
  imports: () => ImportSessionValue
  cleaning: () => CleaningSessionValue
  unmount: () => void
}

function setup(
  engine: ComputeEngine,
  recipe: Recipe | null,
  options: ReplaySessionOptions = {},
): Harness {
  let replay: ReplaySessionValue | undefined
  let importValue: ImportSessionValue | undefined
  let cleaningValue: CleaningSessionValue | undefined

  function Probe() {
    importValue = useImportSession()
    cleaningValue = useCleaningSession()
    replay = useReplaySession(recipe, options)
    return null
  }

  const rendered = render(
    <ComputeEngineContext.Provider value={engine}>
      <ImportSessionProvider>
        <CleaningSessionProvider>
          <Probe />
        </CleaningSessionProvider>
      </ImportSessionProvider>
    </ComputeEngineContext.Provider>,
  )

  const session = (): ReplaySessionValue => {
    if (replay === undefined) throw new Error('the replay probe never rendered')
    return replay
  }
  const imports = (): ImportSessionValue => {
    if (importValue === undefined) throw new Error('the import probe never rendered')
    return importValue
  }
  const cleaning = (): CleaningSessionValue => {
    if (cleaningValue === undefined) throw new Error('the cleaning probe never rendered')
    return cleaningValue
  }

  return { session, imports, cleaning, unmount: rendered.unmount }
}

async function choose(harness: Harness, text: string, fileName = 'staff.csv'): Promise<void> {
  await act(async () => {
    harness.session().chooseFile(fileName, encode(text))
  })
}

async function waitForStatus(harness: Harness, status: ReplaySessionValue['status']): Promise<void> {
  await waitFor(
    () => {
      if (harness.session().status !== status) {
        throw new Error(`the replay status is ${harness.session().status}`)
      }
    },
    { timeout: 3_000 },
  )
}

afterEach(() => {
  cleanup()
  FakeWorker.instances = []
})

describe('replay session', () => {
  it('starts idle with the recipe settings', () => {
    const engine = new CountingEngine()
    const recipe = trimRecipe({
      importSettings: { delimiter: ';', encoding: 'windows-1252', headerRecordIndex: 2 },
    })

    const harness = setup(engine, recipe)

    expect(harness.session().status).toBe('idle')
    expect(harness.session().file).toBeNull()
    expect(harness.session().settings).toEqual({
      delimiter: ';',
      encoding: 'windows-1252',
      headerRecordIndex: 2,
    })
    expect(engine.stageImports).toHaveLength(0)
  })

  it('moves through staging, projecting and ready with a worker engine', async () => {
    const fake = new FakeWorker({ autoRespond: false })
    const engine = workerEngine(fake)
    const harness = setup(engine, trimRecipe())

    await choose(harness, 'id,name\n 1 , Ada \n')
    await waitFor(() => expect(fake.received).toHaveLength(1))
    expect(harness.session().status).toBe('staging')
    expect(harness.session().file?.fileName).toBe('staff.csv')

    fake.flushNext()
    await waitForStatus(harness, 'projecting')
    expect(fake.received.map((message) => message.type)).toEqual(['stageImport', 'projectReplay'])

    fake.flushNext()
    await waitForStatus(harness, 'ready')

    const staged = harness.session().staged
    if (staged === null) throw new Error('the staged import is missing')
    expect(staged.dataset.rows).toEqual([[' 1 ', ' Ada ']])
    const projection = harness.session().projection
    if (projection === null || !projection.ok) throw new Error('the projection is missing')
    expect(projection.dataset.rows).toEqual([['1', 'Ada']])
    const stageRequest = fake.received[0]
    if (stageRequest?.type !== 'stageImport') throw new Error('no staged import was posted')
    expect(harness.session().revision).toBe(stageRequest.revision)
  })

  it('shows an import failure and recovers with another file', async () => {
    const engine = new CountingEngine()
    const harness = setup(engine, trimRecipe())

    await choose(harness, 'id,name\n1,"oops')
    await waitForStatus(harness, 'importFailed')
    expect(engine.projections).toHaveLength(0)
    const failed = harness.session().failedImport
    if (failed === null) throw new Error('the failed import is missing')
    expect(failed.errors[0]?.code).toBe('parse-error')

    await choose(harness, 'id,name\n1,Ada\n', 'fixed.csv')
    await waitForStatus(harness, 'ready')
    expect(harness.session().failedImport).toBeNull()
  })

  it('never projects a blocked replay and lists the missing column with its step', async () => {
    const engine = new CountingEngine()
    const recipe = trimRecipe({
      operations: [TRIM_NAME, TRIM_ALL],
      sourceColumns: SOURCE_COLUMNS,
    })
    const harness = setup(engine, recipe)

    await choose(harness, 'id\n1\n')
    await waitForStatus(harness, 'blocked')

    expect(engine.projections).toHaveLength(0)
    const blocking = harness.session().compatibility?.blocking ?? []
    expect(blocking).toHaveLength(1)
    expect(blocking[0]?.code).toBe('missing-column')
    expect(blocking[0]?.code === 'missing-column' ? blocking[0].stepIndexes : []).toEqual([0])
  })

  it('ignores a superseded staged import instead of showing an error', async () => {
    const engine = new SupersededStageEngine()
    const harness = setup(engine, trimRecipe())

    await choose(harness, 'id,name\n1,Ada\n', 'first.csv')
    await waitFor(() => expect(engine.stageImports).toHaveLength(1))
    expect(harness.session().status).toBe('staging')
    expect(harness.session().errorMessage).toBeNull()

    await choose(harness, 'id,name\n2,Grace\n', 'second.csv')
    await waitForStatus(harness, 'ready')
    expect(harness.session().file?.fileName).toBe('second.csv')
    expect(engine.stageImports).toHaveLength(2)
    expect(engine.stageImports[1]?.revision ?? 0).toBeGreaterThan(
      engine.stageImports[0]?.revision ?? 0,
    )
  })

  it('keeps only the latest of two quick file choices', async () => {
    const fake = new FakeWorker({ autoRespond: false })
    const engine = workerEngine(fake)
    const harness = setup(engine, trimRecipe())

    await act(async () => {
      harness.session().chooseFile('first.csv', encode('id,name\n1,First\n'))
      harness.session().chooseFile('latest.csv', encode('id,name\n2,Latest\n'))
    })
    await waitFor(() => expect(fake.received).toHaveLength(1))

    fake.flushNext()
    await waitFor(() => expect(fake.received).toHaveLength(2))
    expect(fake.received[1]?.type).toBe('stageImport')
    expect(harness.session().status).toBe('staging')
    expect(harness.session().staged).toBeNull()

    await fake.flushAll()
    await waitForStatus(harness, 'ready')

    expect(harness.session().file?.fileName).toBe('latest.csv')
    const projection = harness.session().projection
    if (projection === null || !projection.ok) throw new Error('the projection is missing')
    expect(projection.dataset.rows).toEqual([['2', 'Latest']])
  })

  it('restages when the worker settings change', async () => {
    const engine = new CountingEngine()
    const recipe = trimRecipe({
      importSettings: { delimiter: ';', encoding: 'utf-8', headerRecordIndex: 1 },
    })
    const harness = setup(engine, recipe)

    await choose(harness, 'id;name\n1;Ada\n')
    await waitForStatus(harness, 'ready')
    expect(engine.stageImports[0]?.settings.delimiter).toBe(';')

    await act(async () => {
      harness.session().changeSettings({ delimiter: ',' })
    })
    await waitForStatus(harness, 'ready')

    expect(engine.stageImports).toHaveLength(2)
    expect(engine.stageImports[1]?.settings.delimiter).toBe(',')
    expect(engine.stageImports[1]?.revision ?? 0).toBeGreaterThan(
      engine.stageImports[0]?.revision ?? 0,
    )
    expect(harness.session().settings.delimiter).toBe(',')
  })

  it('adopts the confirmed replay without importing the file again', async () => {
    const engine = new CountingEngine()
    const recipe = trimRecipe()
    const onAdopted = vi.fn()
    const harness = setup(engine, recipe, { onAdopted })

    await choose(harness, 'id,name\n 1 , Ada \n', 'customers.csv')
    await waitForStatus(harness, 'ready')
    const revision = harness.session().revision
    const staged = harness.session().staged
    if (revision === null || staged === null) throw new Error('the staged replay is incomplete')

    await act(async () => {
      harness.session().confirm()
    })
    await waitFor(() => {
      if (harness.cleaning().result === null) throw new Error('the apply is still running')
    })

    expect(engine.imports).toBe(0)
    expect(engine.stageImports).toHaveLength(1)
    expect(engine.commits).toHaveLength(1)
    expect(engine.commits[0]?.revision).toBe(revision)

    expect(harness.imports().result).toBe(staged)
    expect(harness.imports().importRevision).toBe(revision)
    expect(harness.imports().fileName).toBe('customers.csv')
    expect(harness.imports().bytes?.byteLength).toBe(encode('id,name\n 1 , Ada \n').byteLength)

    expect(harness.cleaning().operations).toEqual([TRIM_ALL])
    expect(harness.cleaning().clearedNotice).toBeNull()
    const applied = harness.cleaning().result
    if (applied === null || !applied.ok) throw new Error('the adopted apply result is missing')
    expect(applied.dataset.rows).toEqual([['1', 'Ada']])
    expect(onAdopted).toHaveBeenCalledTimes(1)
  })

  it('adopts through the worker after committing the staged slot', async () => {
    const fake = new FakeWorker()
    const engine = workerEngine(fake)
    const recipe = trimRecipe()
    const harness = setup(engine, recipe)

    await choose(harness, 'id,name\n 1 , Ada \n')
    await waitForStatus(harness, 'ready')

    await act(async () => {
      harness.session().confirm()
    })
    await waitFor(() => {
      if (harness.cleaning().result === null) throw new Error('the apply is still running')
    })

    const types = fake.received.map((message) => message.type)
    expect(types.filter((type) => type === 'stageImport')).toHaveLength(1)
    expect(types.filter((type) => type === 'import')).toHaveLength(0)
    expect(types.filter((type) => type === 'commitStaged')).toHaveLength(1)
    expect(harness.imports().importRevision).toBe(harness.session().revision)
    const applied = harness.cleaning().result
    if (applied === null || !applied.ok) throw new Error('the adopted apply result is missing')
    expect(applied.dataset.rows).toEqual([['1', 'Ada']])
  })

  it('cancels without touching the workspace and discards exactly once', async () => {
    const engine = new CountingEngine()
    const recipe = trimRecipe()
    const onCancelled = vi.fn()
    const harness = setup(engine, recipe, { onCancelled })

    await choose(harness, 'id,name\n1,Ada\n')
    await waitForStatus(harness, 'ready')
    const revision = harness.session().revision
    if (revision === null) throw new Error('the staged revision is missing')

    await act(async () => {
      harness.session().cancel()
    })
    await waitFor(() => expect(engine.discards).toBe(1))
    expect(onCancelled).toHaveBeenCalledTimes(1)

    expect(harness.imports().result).toBeNull()
    expect(harness.imports().fileName).toBe('')
    expect(harness.cleaning().operations).toEqual([])
    expect(harness.cleaning().result).toBeNull()
    await expect(
      engine.delegate.projectReplay({ revision, operations: [TRIM_ALL] }),
    ).rejects.toThrow('The staged import is not available for this revision.')

    harness.unmount()
    await waitFor(() => expect(engine.discards).toBe(1))
  })

  it('discards the staged slot when the screen unmounts', async () => {
    const engine = new CountingEngine()
    const harness = setup(engine, trimRecipe())

    await choose(harness, 'id,name\n1,Ada\n')
    await waitForStatus(harness, 'ready')

    harness.unmount()
    await waitFor(() => expect(engine.discards).toBe(1))
    expect(harness.imports().result).toBeNull()
  })

  it('restages once when the worker loses the staged import twice', async () => {
    const fake = new FakeWorker()
    fake.loseProjections = 2
    const engine = workerEngine(fake)
    const harness = setup(engine, trimRecipe())

    await choose(harness, 'id,name\n 1 , Ada \n')
    await waitForStatus(harness, 'ready')

    const stageImports = fake.received.filter((message) => message.type === 'stageImport')
    expect(stageImports).toHaveLength(3)
    const revisions = stageImports.map((message) =>
      message.type === 'stageImport' ? message.revision : 0,
    )
    expect(revisions[1]).toBe(revisions[0])
    expect(revisions[2] ?? 0).toBeGreaterThan(revisions[0] ?? 0)
    expect(harness.session().revision).toBe(revisions[2])

    const projection = harness.session().projection
    if (projection === null || !projection.ok) throw new Error('the projection is missing')
    expect(projection.dataset.rows).toEqual([['1', 'Ada']])
  })

  it('shows a try-again error when the staged import is lost after one restage', async () => {
    const fake = new FakeWorker()
    fake.loseProjections = 4
    const engine = workerEngine(fake)
    const harness = setup(engine, trimRecipe())

    await choose(harness, 'id,name\n1,Ada\n')
    await waitForStatus(harness, 'error')
    expect(harness.session().errorMessage).toContain('lost the staged import a second time')
    expect(harness.session().file?.fileName).toBe('staff.csv')

    fake.loseProjections = 0
    await act(async () => {
      harness.session().retry()
    })
    await waitForStatus(harness, 'ready')
  })

  it('restages on the main thread after the worker falls back', async () => {
    const fake = new FakeWorker()
    fake.crashOnProject = true
    const engine = workerEngine(fake)
    const harness = setup(engine, trimRecipe())

    await choose(harness, 'id,name\n 1 , Ada \n')
    await waitForStatus(harness, 'ready')

    expect(fake.received.filter((message) => message.type === 'stageImport')).toHaveLength(1)
    const projection = harness.session().projection
    if (projection === null || !projection.ok) throw new Error('the projection is missing')
    expect(projection.dataset.rows).toEqual([['1', 'Ada']])
  })

  it('applies the same projection as the pure core for the same dataset and steps', async () => {
    const engine = new CountingEngine()
    const recipe = trimRecipe()
    const harness = setup(engine, recipe)

    await choose(harness, 'id,name\n 1 , Ada \n2,  Grace\n')
    await waitForStatus(harness, 'ready')

    const imported = importCsv(encode('id,name\n 1 , Ada \n2,  Grace\n'), {})
    if (!imported.ok) throw new Error('the fixture import failed')
    const expected = applyOperations(imported.dataset, recipe.operations)
    expect(harness.session().projection).toEqual(expected)
  })
})
