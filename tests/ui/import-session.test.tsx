// @vitest-environment jsdom

import { act, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { columnDisplayNames } from '../../src/core/import/dataset'
import { ImportSessionProvider } from '../../src/ui/import-session'
import { useImportSession, type ImportSessionValue } from '../../src/ui/import-session-context'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

// Written as codepoints so no invisible or mis-encoded character can enter this file.
const REPLACEMENT = String.fromCharCode(0xfffd)
const E_ACUTE = String.fromCharCode(0xe9)

/** "id,name" + "1,caf" + the byte 0xE9, which only decodes cleanly outside UTF-8. */
function windows1252Bytes(): Uint8Array {
  const prefix = encode('id,name\n1,caf')
  const bytes = new Uint8Array(prefix.length + 1)
  bytes.set(prefix)
  bytes[prefix.length] = 0xe9
  return bytes
}

function setup() {
  let current: ImportSessionValue | undefined

  function Probe() {
    const session = useImportSession()
    current = session
    const result = session.result
    const dataset = result !== null && result.ok ? result.dataset : null
    return (
      <div>
        <span data-testid="file-name">{session.fileName}</span>
        <span data-testid="size">{session.sizeBytes}</span>
        <span data-testid="headers">
          {dataset === null ? 'no dataset' : columnDisplayNames(dataset.columns).join('|')}
        </span>
        <span data-testid="source">
          {result !== null && result.ok ? result.detected.delimiterSource : 'none'}
        </span>
        <span data-testid="ignored">
          {result !== null && result.ok ? result.ignoredRecords.length : 'none'}
        </span>
        <span data-testid="first-cell">{dataset === null ? 'none' : (dataset.rows[0]?.[1] ?? '')}</span>
        <span data-testid="errors">
          {result !== null && !result.ok ? (result.errors[0]?.code ?? '') : ''}
        </span>
      </div>
    )
  }

  render(
    <ImportSessionProvider>
      <Probe />
    </ImportSessionProvider>,
  )

  const session = (): ImportSessionValue => {
    if (current === undefined) throw new Error('probe never rendered')
    return current
  }
  const read = (testId: string): string => screen.getByTestId(testId).textContent ?? ''
  const waitForResult = async (): Promise<void> => {
    await waitFor(
      () => {
        if (session().result === null) throw new Error('the import is still running')
      },
      { timeout: 3_000 },
    )
  }

  return {
    session,
    read,
    openFile: async (bytes: Uint8Array, fileName = 'sample.csv') => {
      act(() => {
        session().openFile(fileName, bytes)
      })
      await waitForResult()
    },
    setDelimiter: async (delimiter: ImportSessionValue['settings']['delimiter']) => {
      act(() => {
        session().setDelimiter(delimiter)
      })
      await waitForResult()
    },
    setEncoding: async (encoding: ImportSessionValue['settings']['encoding']) => {
      act(() => {
        session().setEncoding(encoding)
      })
      await waitForResult()
    },
    setHeaderRecordIndex: async (headerRecordIndex: number) => {
      act(() => {
        session().setHeaderRecordIndex(headerRecordIndex)
      })
      await waitForResult()
    },
  }
}

describe('import session', () => {
  it('starts with no file, no result, and default settings', () => {
    const harness = setup()

    expect(harness.read('file-name')).toBe('')
    expect(harness.read('size')).toBe('0')
    expect(harness.read('headers')).toBe('no dataset')
    expect(harness.session().bytes).toBeNull()
    expect(harness.session().result).toBeNull()
    expect(harness.session().settings).toEqual({
      delimiter: 'auto',
      encoding: 'utf-8',
      headerRecordIndex: 1,
    })
  })

  it('retains the file name and the byte size of the opened file', async () => {
    const harness = setup()
    const bytes = encode('id,name\n1,A\n2,B')

    await harness.openFile(bytes, 'customers.csv')

    expect(harness.read('file-name')).toBe('customers.csv')
    expect(harness.read('size')).toBe(String(bytes.byteLength))
    expect(harness.read('headers')).toBe('id|name')
  })

  it('re-imports the retained bytes when the delimiter changes', async () => {
    const harness = setup()
    await harness.openFile(encode('id;name\n1;Ada\n2;Grace'))

    expect(harness.read('headers')).toBe('id|name')
    expect(harness.read('source')).toBe('detected')

    await harness.setDelimiter(',')
    expect(harness.read('headers')).toBe('id;name')
    expect(harness.read('source')).toBe('override')

    await harness.setDelimiter('auto')
    expect(harness.read('headers')).toBe('id|name')
    expect(harness.read('source')).toBe('detected')
  })

  it('re-imports when the header row changes and reports the records above it', async () => {
    const harness = setup()
    await harness.openFile(encode('meta\nid,name\n1,A'))

    // Record 1 is the single-cell "meta", so the wider record below it adds a synthetic
    // column (BEHAVIOR section 10) rather than dropping the extra cell.
    expect(harness.read('headers')).toBe('meta|Extra 1')
    expect(harness.read('ignored')).toBe('0')

    await harness.setHeaderRecordIndex(2)
    expect(harness.read('headers')).toBe('id|name')
    expect(harness.read('ignored')).toBe('1')
  })

  it('re-imports when the encoding changes', async () => {
    const harness = setup()
    await harness.openFile(windows1252Bytes())

    expect(harness.read('first-cell')).toBe(`caf${REPLACEMENT}`)

    await harness.setEncoding('windows-1252')
    expect(harness.read('first-cell')).toBe(`caf${E_ACUTE}`)
  })

  it('keeps the retained bytes byte-identical across re-imports', async () => {
    const harness = setup()
    const bytes = encode('id,name\n1,A,extra\n2,B')
    const snapshot = Array.from(bytes)

    await harness.openFile(bytes)
    await harness.setDelimiter(',')
    await harness.setDelimiter(';')
    await harness.setDelimiter('auto')
    await harness.setEncoding('windows-1252')
    await harness.setHeaderRecordIndex(2)

    expect(Array.from(bytes)).toEqual(snapshot)
    expect(Array.from(harness.session().bytes ?? new Uint8Array())).toEqual(snapshot)
  })

  it('keeps a failed import as an error result instead of a dataset', async () => {
    const harness = setup()

    await harness.openFile(encode('id,name\n1,"oops'))

    expect(harness.read('headers')).toBe('no dataset')
    expect(harness.read('errors')).toBe('parse-error')
  })

  it('resets the settings when another file is opened', async () => {
    const harness = setup()
    await harness.openFile(encode('a,b\n1,2'), 'first.csv')
    await harness.setDelimiter('|')

    await harness.openFile(encode('id;name\n1;Ada'), 'second.csv')

    expect(harness.read('file-name')).toBe('second.csv')
    expect(harness.session().settings.delimiter).toBe('auto')
    expect(harness.read('headers')).toBe('id|name')
  })
})
