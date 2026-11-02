// @vitest-environment jsdom

import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import type { ComputeEngine } from '../../src/compute/compute-engine'
import { ComputeEngineProvider } from '../../src/ui/compute/ComputeEngineProvider'
import { ImportPage } from '../../src/ui/ImportPage'
import { ImportSessionProvider } from '../../src/ui/import-session'
import { useImportSession, type ImportSessionValue } from '../../src/ui/import-session-context'

// Written out so the test pins the exact user-visible sentence.
const FALLBACK_NOTICE =
  'Background processing is unavailable; CleanSheet is running on the main page, which may freeze on large files.'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

interface ProviderProps {
  engine?: ComputeEngine
  createWorker?: () => Worker
}

function renderImportPage(props: ProviderProps = {}) {
  let current: ImportSessionValue | undefined

  function Probe() {
    current = useImportSession()
    return null
  }

  render(
    <MemoryRouter>
      <ComputeEngineProvider {...props}>
        <ImportSessionProvider>
          <ImportPage />
          <Probe />
        </ImportSessionProvider>
      </ComputeEngineProvider>
    </MemoryRouter>,
  )

  return (): ImportSessionValue => {
    if (current === undefined) throw new Error('probe never rendered')
    return current
  }
}

async function openFile(session: () => ImportSessionValue, text: string): Promise<void> {
  await act(async () => {
    session().openFile('staff.csv', encode(text))
  })
}

describe('compute fallback', () => {
  it('runs on the main page and shows the notice when the worker cannot start', async () => {
    const createWorker = vi.fn(() => {
      throw new Error('no worker here')
    })
    const session = renderImportPage({ createWorker })
    expect(screen.queryByText(FALLBACK_NOTICE)).toBeNull()

    await openFile(session, 'id,name\n1,Ada\n')

    expect(await screen.findByText(FALLBACK_NOTICE)).toBeInTheDocument()
    expect(await screen.findByRole('table')).toHaveTextContent('Ada')
    expect(createWorker).toHaveBeenCalledTimes(1)
  })

  it('shows the notice immediately when the environment has no Worker constructor', () => {
    const holder = globalThis as unknown as Record<string, unknown>
    const original = holder.Worker
    delete holder.Worker
    try {
      renderImportPage()

      expect(screen.getByText(FALLBACK_NOTICE)).toBeInTheDocument()
    } finally {
      if (original !== undefined) holder.Worker = original
    }
  })

  it('shows an engine failure in the import error area', async () => {
    const engine: ComputeEngine = {
      import: () => Promise.reject(new Error('The compute engine crashed.')),
      apply: () => Promise.reject(new Error('apply is not used here')),
      preview: () => Promise.reject(new Error('preview is not used here')),
      stageImport: () => Promise.reject(new Error('stageImport is not used here')),
      projectReplay: () => Promise.reject(new Error('projectReplay is not used here')),
      commitStaged: () => Promise.reject(new Error('commitStaged is not used here')),
      discardStaged: () => Promise.reject(new Error('discardStaged is not used here')),
      analyzeExport: () => Promise.reject(new Error('analyzeExport is not used here')),
      exportCsv: () => Promise.reject(new Error('exportCsv is not used here')),
    }
    const session = renderImportPage({ engine })

    await openFile(session, 'id,name\n1,Ada\n')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('The file could not be processed.')
    expect(alert).toHaveTextContent('The compute engine crashed.')
    expect(screen.queryByRole('table')).toBeNull()
  })
})
