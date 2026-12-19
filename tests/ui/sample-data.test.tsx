// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import sampleCsv from '../../src/assets/sample-customers.csv?raw'
import { App } from '../../src/ui/App'

const SAMPLE_BYTES = new TextEncoder().encode(sampleCsv)

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
}

async function clickSample(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Try the sample file' }))
  })
  await waitFor(
    () => {
      if (
        screen.queryAllByText(/sample-customers\.csv/).length === 0
        || (screen.queryByRole('table') === null && screen.queryByRole('button', { name: 'Download original file' }) === null)
      ) {
        throw new Error('the sample import has not finished parsing')
      }
    },
  )
}

describe('sample data entry points', () => {
  it('offers the sample on Home with its fictional-data label', () => {
    renderAt('/')

    expect(screen.getByRole('heading', { level: 2, name: 'Sample data (fictional)' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try the sample file' })).toBeInTheDocument()
  })

  it('shows the sample button in the Cleaning empty state and hides it once a file is open', async () => {
    renderAt('/clean')

    expect(screen.getByRole('heading', { level: 2, name: 'Sample data (fictional)' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try the sample file' })).toBeInTheDocument()

    await clickSample()

    expect(screen.queryByRole('button', { name: 'Try the sample file' })).toBeNull()
    expect(screen.queryByRole('heading', { level: 2, name: 'Sample data (fictional)' })).toBeNull()
  })

  it('names the helper activities the sample supports', () => {
    renderAt('/clean')

    expect(screen.getByText(/fictional customer list/)).toBeInTheDocument()
    expect(screen.getByText(/removing empty rows and duplicates/)).toBeInTheDocument()
    expect(screen.getByText(/filling missing values/)).toBeInTheDocument()
    expect(screen.getByText(/saving a recipe/)).toBeInTheDocument()
    expect(screen.getByText(/replaying the recipe on it/)).toBeInTheDocument()
    expect(screen.getByText(/exporting/)).toBeInTheDocument()
  })

  it('opens the sample from Home through the normal import path', async () => {
    renderAt('/')

    await clickSample()

    expect(screen.getByRole('heading', { level: 1, name: 'Cleaning workspace' })).toBeInTheDocument()
    expect(screen.getByText('sample-customers.csv', { exact: true })).toBeInTheDocument()
    expect(screen.getByRole('table')).toBeInTheDocument()
  })
})

describe('sample data original download', () => {
  const blobs = new Map<string, Blob>()
  let createObjectURL: (blob: Blob) => string

  beforeEach(() => {
    blobs.clear()
    createObjectURL = (blob: Blob) => {
      const url = `blob:mock/${blobs.size + 1}`
      blobs.set(url, blob)
      return url
    }
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: createObjectURL })
  })

  afterEach(() => {
    cleanup()
    Reflect.deleteProperty(URL, 'createObjectURL')
  })

  it('downloads the original file with exactly the bundled bytes', async () => {
    renderAt('/clean')

    await clickSample()
    fireEvent.click(screen.getByRole('button', { name: 'Download original file' }))

    const blob = [...blobs.values()][0]
    if (blob === undefined) throw new Error('the page created no object URL')
    expect(Array.from(new Uint8Array(await blob.arrayBuffer()))).toEqual(Array.from(SAMPLE_BYTES))
  })
})
