// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import {
  MainThreadEngine,
} from '../../src/compute/MainThreadEngine'
import type { ComputeEngine, ExportCsvInput } from '../../src/compute/compute-engine'
import type { ExportFileResult } from '../../src/core/export/result'
import type { ProjectDatasetVersion } from '../../src/core/projects/model'
import {
  ProjectRepositoryError,
  type ProjectRepository,
} from '../../src/core/projects/repository'
import type { SessionSettings } from '../../src/ui/import-session-context'
import { CleanPage } from '../../src/ui/CleanPage'
import { CleaningSessionProvider } from '../../src/ui/cleaning-session'
import { useCleaningSession, type CleaningSessionValue } from '../../src/ui/cleaning-session-context'
import { ComputeEngineProvider } from '../../src/ui/compute/ComputeEngineProvider'
import { ImportSessionProvider } from '../../src/ui/import-session'
import { useImportSession, type ImportSessionValue } from '../../src/ui/import-session-context'
import { ProjectStoreProvider } from '../../src/ui/projects/ProjectStoreProvider'
import { createProjectRepositoryStub } from './project-repository-stub'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

const PROJECT_ID = 'project-1'
const DATASET_ID = 'dataset-1'
const PARENT_VERSION_ID = 'version-1'
const CLEAN_PATH = `/clean?projectId=${PROJECT_ID}&datasetId=${DATASET_ID}&versionId=${PARENT_VERSION_ID}`

const SAVE_BUTTON = 'Save cleaned result as version'
const SAVED_STATUS = 'Version save status'

type VersionInput = Parameters<ProjectRepository['createDatasetVersion']>[0]

function makeVersion(overrides: Partial<ProjectDatasetVersion> = {}): ProjectDatasetVersion {
  return {
    id: 'version-2',
    projectId: PROJECT_ID,
    datasetId: DATASET_ID,
    version: 2,
    parentVersionId: PARENT_VERSION_ID,
    sourceFileId: 'source-1',
    engine: 'csv',
    storageKind: 'snapshot',
    contentHash: `sha256:${'a'.repeat(64)}`,
    payload: new Blob(['id,name\r\n1,Ada\r\n2,Grace\r\n'], { type: 'text/csv' }),
    importSettings: { delimiter: ',', encoding: 'utf-8', headerRecordIndex: 1 },
    rowCount: 2,
    columnCount: 2,
    operationLog: [],
    restoredFromVersionId: null,
    createdAt: '2026-12-12T10:00:00.000Z',
    ...overrides,
  }
}

function makeSavedVersion(input: VersionInput): ProjectDatasetVersion {
  return makeVersion({
    id: 'version-2',
    version: 2,
    parentVersionId: input.parentVersionId,
    rowCount: input.rowCount,
    columnCount: input.columnCount,
    operationLog: input.operationLog,
    importSettings: input.importSettings ?? null,
    payload: input.payload,
  })
}

class HeldExportEngine extends MainThreadEngine {
  readonly pending: Array<{ input: ExportCsvInput; resolve: (result: ExportFileResult) => void }> = []

  override exportCsv(input: ExportCsvInput): Promise<ExportFileResult> {
    return new Promise((resolve) => {
      this.pending.push({ input, resolve })
    })
  }

  async settle(index: number): Promise<void> {
    const item = this.pending[index]
    if (item === undefined) throw new Error(`Export ${index} was never requested`)
    const result = await super.exportCsv(item.input)
    await act(async () => {
      item.resolve(result)
      await Promise.resolve()
    })
  }
}

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="location-search">{location.search}</output>
}

interface SetupOptions {
  path?: string
  repository?: ProjectRepository
  engine?: ComputeEngine
}

function setup(options: SetupOptions = {}) {
  const repository = options.repository ?? createProjectRepositoryStub()
  const engine = options.engine ?? new MainThreadEngine()
  let importSession: ImportSessionValue | undefined
  let cleaningSession: CleaningSessionValue | undefined

  function Probe() {
    const importedValue = useImportSession()
    const cleaningValue = useCleaningSession()
    useEffect(() => {
      importSession = importedValue
      cleaningSession = cleaningValue
    }, [importedValue, cleaningValue])
    return null
  }

  render(
    <MemoryRouter initialEntries={[options.path ?? CLEAN_PATH]}>
      <ProjectStoreProvider repository={repository}>
        <ComputeEngineProvider engine={engine}>
          <ImportSessionProvider>
            <CleaningSessionProvider>
              <Routes>
                <Route path="/clean" element={<CleanPage />} />
                <Route path="/projects/:projectId" element={<p>Project overview</p>} />
              </Routes>
              <Probe />
              <LocationProbe />
            </CleaningSessionProvider>
          </ImportSessionProvider>
        </ComputeEngineProvider>
      </ProjectStoreProvider>
    </MemoryRouter>,
  )

  const imported = (): ImportSessionValue => {
    if (importSession === undefined) throw new Error('import probe never rendered')
    return importSession
  }
  const cleaning = (): CleaningSessionValue => {
    if (cleaningSession === undefined) throw new Error('cleaning probe never rendered')
    return cleaningSession
  }

  async function openCsv(
    text: string,
    fileName = 'sample.csv',
    settings?: SessionSettings,
  ): Promise<void> {
    act(() => {
      imported().openFile(fileName, encode(text), settings)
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

  async function addTrimStep(): Promise<void> {
    fireEvent.click(screen.getByRole('button', { name: 'Add step' }))
    await waitForApply()
  }

  async function addRemoveEmptyRowsStep(): Promise<void> {
    fireEvent.change(screen.getByLabelText('Operation'), {
      target: { value: 'removeEmptyRows' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add step' }))
    await waitForApply()
  }

  return {
    repository,
    engine,
    imported,
    cleaning,
    openCsv,
    addTrimStep,
    addRemoveEmptyRowsStep,
    clickSave(): void {
      fireEvent.click(screen.getByRole('button', { name: SAVE_BUTTON }))
    },
    doubleClickSave(): void {
      const button = screen.getByRole('button', { name: SAVE_BUTTON })
      act(() => {
        button.click()
        button.click()
      })
    },
    search(): string {
      return screen.getByTestId('location-search').textContent ?? ''
    },
  }
}

describe('saving approved cleaning results as project versions', () => {
  it('never creates a version for a preview or a step edit', async () => {
    const createDatasetVersion = vi.fn(async (input: VersionInput) => makeSavedVersion(input))
    const harness = setup({
      repository: createProjectRepositoryStub({ createDatasetVersion }),
    })
    await harness.openCsv('id,name\n1, Ada \n2,Grace\n')
    await harness.addTrimStep()

    fireEvent.click(screen.getByRole('button', { name: 'Preview effect' }))

    expect(
      await screen.findByRole('heading', { name: 'Preview: Trim whitespace (all columns)' }),
    ).toBeInTheDocument()
    expect(createDatasetVersion).not.toHaveBeenCalled()
    expect(screen.getByRole('status', { name: SAVED_STATUS }).textContent).toBe('')
  })

  it('writes one immutable snapshot for one explicit save, even with repeated clicks', async () => {
    const createDatasetVersion = vi.fn(async (input: VersionInput) => makeSavedVersion(input))
    const harness = setup({
      repository: createProjectRepositoryStub({ createDatasetVersion }),
    })
    await harness.openCsv('id,name\n1, Ada \n2,Grace\n', 'sample.csv', {
      delimiter: ',',
      encoding: 'utf-8',
      headerRecordIndex: 1,
    })
    await harness.addTrimStep()

    harness.doubleClickSave()

    await waitFor(() => expect(createDatasetVersion).toHaveBeenCalledTimes(1))
    const input = createDatasetVersion.mock.calls[0]?.[0]
    if (input === undefined) throw new Error('createDatasetVersion was not called')

    expect(input).toMatchObject({
      projectId: PROJECT_ID,
      datasetId: DATASET_ID,
      parentVersionId: PARENT_VERSION_ID,
      engine: 'csv',
      rowCount: 2,
      columnCount: 2,
      importSettings: { delimiter: ',', encoding: 'utf-8', headerRecordIndex: 1 },
    })
    expect(input.operationLog).toEqual([{
      type: 'trim',
      parametersJson: JSON.stringify({ scope: { kind: 'all' } }),
      softwareVersion: '0.0.0',
      schemaVersion: 1,
    }])
    expect(await input.payload.text()).toBe('id,name\r\n1,Ada\r\n2,Grace\r\n')

    expect(await screen.findByText('Saved version 2.')).toBeInTheDocument()
    await waitFor(() => expect(harness.search()).toContain('versionId=version-2'))
  })

  it('requires reopening the committed snapshot before another save', async () => {
    const createDatasetVersion = vi.fn(async (input: VersionInput) => makeSavedVersion(input))
    const harness = setup({
      repository: createProjectRepositoryStub({ createDatasetVersion }),
    })
    await harness.openCsv('id,name\n1, Ada \n2,Grace\n')
    await harness.addTrimStep()

    harness.clickSave()
    await waitFor(() => expect(createDatasetVersion).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(harness.search()).toContain('versionId=version-2'))
    expect(harness.search()).toContain('needsReopen=1')

    await harness.addRemoveEmptyRowsStep()
    expect(screen.getByRole('button', { name: SAVE_BUTTON })).toBeDisabled()
    expect(screen.getByText(
      'This version was saved. Reopen the latest version from project history before saving further changes.',
    )).toBeInTheDocument()
    expect(createDatasetVersion).toHaveBeenCalledTimes(1)
  })

  it('saves new operations against a reopened snapshot as the new parent', async () => {
    const createDatasetVersion = vi.fn(async (input: VersionInput) => makeSavedVersion(input))
    const harness = setup({
      path: `/clean?projectId=${PROJECT_ID}&datasetId=${DATASET_ID}&versionId=version-2`,
      repository: createProjectRepositoryStub({ createDatasetVersion }),
    })
    await harness.openCsv('id,name\r\n1,Ada\r\n,\r\n2,Grace\r\n')
    await harness.addRemoveEmptyRowsStep()

    harness.clickSave()
    await waitFor(() => expect(createDatasetVersion).toHaveBeenCalledTimes(1))
    const next = createDatasetVersion.mock.calls[0]?.[0]
    if (next === undefined) throw new Error('The reopened snapshot was not saved')
    expect(next.parentVersionId).toBe('version-2')
    expect(next.operationLog.map((entry) => entry.type)).toEqual(['removeEmptyRows'])
    expect(await next.payload.text()).toBe('id,name\r\n1,Ada\r\n2,Grace\r\n')
  })

  it('keeps multiple operations in their approved order and saves their combined result', async () => {
    const createDatasetVersion = vi.fn(async (input: VersionInput) => makeSavedVersion(input))
    const harness = setup({
      repository: createProjectRepositoryStub({ createDatasetVersion }),
    })
    await harness.openCsv('id,name\n1, Ada \n , \n2,Grace\n')
    await harness.addTrimStep()
    await harness.addRemoveEmptyRowsStep()

    harness.clickSave()
    await waitFor(() => expect(createDatasetVersion).toHaveBeenCalledTimes(1))
    const input = createDatasetVersion.mock.calls[0]?.[0]
    if (input === undefined) throw new Error('createDatasetVersion was not called')

    expect(input.operationLog.map((entry) => entry.type)).toEqual(['trim', 'removeEmptyRows'])
    expect(input.operationLog.map((entry) => JSON.parse(entry.parametersJson))).toEqual([
      { scope: { kind: 'all' } },
      {},
    ])
    expect(input.rowCount).toBe(2)
    expect(input.columnCount).toBe(2)
    expect(await input.payload.text()).toBe('id,name\r\n1,Ada\r\n2,Grace\r\n')
  })

  it('keeps a saved version in project history after the steps are cleared', async () => {
    const createDatasetVersion = vi.fn(async (input: VersionInput) => makeSavedVersion(input))
    const repository = createProjectRepositoryStub({
      createDatasetVersion,
      removeDatasetReference: vi.fn(async () => false),
    })
    const harness = setup({ repository })
    await harness.openCsv('id,name\n1, Ada \n2,Grace\n')
    await harness.addTrimStep()
    harness.clickSave()
    await waitFor(() => expect(createDatasetVersion).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole('button', { name: 'Remove all steps' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove all' }))

    expect(createDatasetVersion).toHaveBeenCalledTimes(1)
    expect(repository.removeDatasetReference).not.toHaveBeenCalled()
    expect(screen.getByText('This version was saved. Reopen the latest version from project history before saving further changes.')).toBeInTheDocument()
    expect(screen.getByRole('status', { name: SAVED_STATUS }).textContent).toBe('')
    await waitFor(() => expect(harness.search()).toContain('versionId=version-2'))
  })

  it('reconciles a committed version when the cleaning steps change during the write', async () => {
    let resolveCommit: (() => void) | null = null
    const createDatasetVersion = vi.fn((input: VersionInput) => new Promise<ProjectDatasetVersion>((resolve) => {
      resolveCommit = () => resolve(makeSavedVersion(input))
    }))
    const harness = setup({
      repository: createProjectRepositoryStub({ createDatasetVersion }),
    })
    await harness.openCsv('id,name\n1, Ada \n2,Grace\n')
    await harness.addTrimStep()

    harness.clickSave()
    await waitFor(() => expect(createDatasetVersion).toHaveBeenCalledTimes(1))

    // The IndexedDB transaction is still pending while the user changes the steps.
    await harness.addRemoveEmptyRowsStep()
    act(() => {
      if (resolveCommit === null) throw new Error('The version transaction was never started')
      resolveCommit()
    })

    // The committed child must become the URL's parent even though the current
    // editing session no longer matches the result that was saved.
    await waitFor(() => expect(harness.search()).toContain('versionId=version-2'))
    expect(harness.search()).toContain('needsReopen=1')
    expect(screen.getByRole('button', { name: SAVE_BUTTON })).toBeDisabled()
    expect(screen.getByRole('status', { name: SAVED_STATUS }).textContent).toBe('')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps the reopen guard when the import-keyed workspace remounts during a write', async () => {
    let resolveCommit: (() => void) | null = null
    const createDatasetVersion = vi.fn((input: VersionInput) => new Promise<ProjectDatasetVersion>((resolve) => {
      resolveCommit = () => resolve(makeSavedVersion(input))
    }))
    const harness = setup({
      repository: createProjectRepositoryStub({ createDatasetVersion }),
    })
    await harness.openCsv('id,name\n1, Ada \n2,Grace\n', 'project-source.csv')
    await harness.addTrimStep()
    harness.clickSave()
    await waitFor(() => expect(createDatasetVersion).toHaveBeenCalledTimes(1))

    // Replacing the import unmounts and remounts CleaningWorkspace while the repository
    // transaction is pending. The URL guard must survive that component lifecycle.
    await harness.openCsv('id,name\n3,Zoe\n', 'replacement.csv')
    act(() => {
      if (resolveCommit === null) throw new Error('The version transaction was never started')
      resolveCommit()
    })

    await waitFor(() => expect(harness.search()).toContain('versionId=version-2'))
    expect(harness.search()).toContain('needsReopen=1')
    expect(screen.getByText(
      'This version was saved. Reopen the latest version from project history before saving further changes.',
    )).toBeInTheDocument()
    expect(screen.getByRole('button', { name: SAVE_BUTTON })).toBeDisabled()
    expect(createDatasetVersion).toHaveBeenCalledTimes(1)
  })

  it('ignores a late serialization for data that has since been replaced', async () => {
    const engine = new HeldExportEngine()
    const createDatasetVersion = vi.fn(async (input: VersionInput) => makeSavedVersion(input))
    const harness = setup({
      engine,
      repository: createProjectRepositoryStub({ createDatasetVersion }),
    })
    await harness.openCsv('id,name\n1, Ada \n2,Grace\n', 'first.csv')
    await harness.addTrimStep()
    harness.clickSave()
    await waitFor(() => expect(engine.pending).toHaveLength(1))

    await harness.openCsv('id,name\n3, Zoe \n', 'second.csv')
    await engine.settle(0)

    expect(createDatasetVersion).not.toHaveBeenCalled()
    expect(screen.getByRole('status', { name: SAVED_STATUS }).textContent).toBe('')
    expect(screen.getByText('second.csv')).toBeInTheDocument()
  })

  it('shows a stale-parent conflict and leaves the version link unchanged', async () => {
    const createDatasetVersion = vi.fn(async () => {
      throw new ProjectRepositoryError(
        'conflict',
        'The dataset changed since this operation began. Reopen the latest version before saving.',
      )
    })
    const harness = setup({
      repository: createProjectRepositoryStub({ createDatasetVersion }),
    })
    await harness.openCsv('id,name\n1, Ada \n2,Grace\n')
    await harness.addTrimStep()

    harness.clickSave()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('The cleaned result was not saved.')
    expect(alert).toHaveTextContent('Reopen the latest version before saving.')
    expect(screen.getByRole('status', { name: SAVED_STATUS }).textContent).toBe('')
    expect(harness.search()).toContain(`versionId=${PARENT_VERSION_ID}`)
  })

  it('reports quota failure honestly without claiming a save', async () => {
    const createDatasetVersion = vi.fn(async () => {
      throw new ProjectRepositoryError(
        'quota-exceeded',
        'Browser storage is full. Removing a dataset reference does not delete its original file.',
      )
    })
    const harness = setup({
      repository: createProjectRepositoryStub({ createDatasetVersion }),
    })
    await harness.openCsv('id,name\n1, Ada \n2,Grace\n')
    await harness.addTrimStep()

    harness.clickSave()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Browser storage is full.')
    expect(screen.getByRole('status', { name: SAVED_STATUS }).textContent).toBe('')
    expect(harness.search()).toContain(`versionId=${PARENT_VERSION_ID}`)
  })

  it('does not add save controls or repository writes to ordinary cleaning', async () => {
    const createDatasetVersion = vi.fn(async (input: VersionInput) => makeSavedVersion(input))
    const repository = createProjectRepositoryStub({ createDatasetVersion })
    const harness = setup({ path: '/clean', repository })
    await harness.openCsv('id,name\n1, Ada \n2,Grace\n')
    await harness.addTrimStep()

    expect(screen.queryByRole('heading', { name: 'Save cleaned result' })).toBeNull()
    expect(createDatasetVersion).not.toHaveBeenCalled()
    expect(harness.search()).toBe('')
  })
})
