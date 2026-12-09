// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ImportSessionProvider } from '../../src/ui/import-session'
import { useImportSession, type ImportSessionValue } from '../../src/ui/import-session-context'
import { ImportPage } from '../../src/ui/ImportPage'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

// Codepoints keep invisible characters out of this file.
const TAB = String.fromCharCode(9)
const LF = String.fromCharCode(10)
const SPACE_DOT = String.fromCharCode(0xb7)
const ARROW = String.fromCharCode(0x2192)
const RETURN = String.fromCharCode(0x21b5)
const REPLACEMENT = String.fromCharCode(0xfffd)
const U_GRAVE = String.fromCharCode(0xfc)

/** The html-like-cells fixture, inlined so this file states its own contract. */
const HTML_LIKE_CELLS = [
  'id,note,tag',
  '1,<img src=x onerror=alert(1)>,a',
  '2,<script>alert(1)</script>,b',
  '3,javascript:alert(1),c',
  '4,[Tabelform](https://example.com/privacy),d',
  '5,Ordinary text with no markup,e',
  '',
].join('\n')

function setup() {
  let current: ImportSessionValue | undefined

  function Probe() {
    current = useImportSession()
    return null
  }

  const { container } = render(
    <MemoryRouter>
      <ImportSessionProvider>
        <ImportPage />
        <Probe />
      </ImportSessionProvider>
    </MemoryRouter>,
  )

  const session = (): ImportSessionValue => {
    if (current === undefined) throw new Error('probe never rendered')
    return current
  }
  const waitForResult = async (): Promise<void> => {
    await waitFor(
      () => {
        if (session().result === null) throw new Error('the import is still running')
      },
    )
  }

  return {
    container,
    session,
    waitForResult,
    async uploadBytes(fileName: string, bytes: Uint8Array): Promise<void> {
      const input = screen.getByLabelText('Choose a CSV file')
      // The page reads the file asynchronously, so the promise must settle inside act.
      await act(async () => {
        fireEvent.change(input, { target: { files: [new File([bytes.slice()], fileName)] } })
      })
      await waitForResult()
    },
    async upload(text: string, fileName = 'sample.csv'): Promise<void> {
      await this.uploadBytes(fileName, encode(text))
    },
    setDelimiter: async (value: string) => {
      fireEvent.change(screen.getByLabelText('Delimiter'), { target: { value } })
      await waitForResult()
    },
    setEncoding: async (value: string) => {
      fireEvent.change(screen.getByLabelText('Encoding'), { target: { value } })
      await waitForResult()
    },
    setHeaderRow: async (value: string) => {
      fireEvent.change(screen.getByLabelText('Header row'), { target: { value } })
      await waitForResult()
    },
    rows(): string[][] {
      const result = session().result
      return result !== null && result.ok ? result.dataset.rows : []
    },
    tableText(): string {
      return screen.getByRole('table').textContent ?? ''
    },
    headerCells(): string[] {
      return screen
        .getAllByRole('columnheader')
        .map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim())
    },
    optionLabels(label: string): string[] {
      return Array.from(screen.getByLabelText(label).querySelectorAll('option')).map(
        (option) => option.textContent ?? '',
      )
    },
  }
}

function renderEmpty(): void {
  render(
    <MemoryRouter>
      <ImportSessionProvider>
        <ImportPage />
      </ImportSessionProvider>
    </MemoryRouter>,
  )
}

describe('import screen empty state', () => {
  it('states the size limits before any file is chosen', () => {
    renderEmpty()

    expect(screen.getByText(/comfortable up to 20 MiB/i)).toBeInTheDocument()
    expect(screen.getByText(/refused above 50 MiB/i)).toBeInTheDocument()
    expect(screen.queryByLabelText('Delimiter')).toBeNull()
  })

  it('says the file is processed locally and never uploaded', () => {
    renderEmpty()

    const intro = screen.getByRole('region', { name: 'About Tabelform' })
    expect(intro).toHaveTextContent(/processed locally in this browser/i)
    expect(intro).toHaveTextContent(/never uploaded/i)
  })

  it('explains what Tabelform does in two honest sentences', () => {
    renderEmpty()

    const text = screen.getByRole('region', { name: 'About Tabelform' }).textContent ?? ''
    expect(text).toContain('Tabelform cleans CSV files.')
    expect(text).toMatch(/shows the table it contains/)
    expect(text.split('.').filter((part) => part.trim() !== '')).toHaveLength(2)
  })

  it('accepts csv and text files through a labelled input', () => {
    renderEmpty()

    expect(screen.getByLabelText('Choose a CSV file').getAttribute('accept')).toBe('.csv,.txt,text/csv')
  })

  it('shows the file name and settings controls once a file is chosen', async () => {
    const harness = setup()

    await harness.upload('id,name\n1,Ada\n', 'staff.csv')

    expect(screen.getByLabelText('Delimiter')).toBeInTheDocument()
    expect(screen.getByLabelText('Encoding')).toBeInTheDocument()
    expect(screen.getByLabelText('Header row')).toBeInTheDocument()
    expect(screen.getByLabelText('Header row')).toHaveValue('1')
    expect(screen.getByLabelText('Header row').querySelectorAll('option')).toHaveLength(20)
    expect(screen.getByText('Record 20')).toBeInTheDocument()
  })
})

describe('import screen drop zone', () => {
  const dropZone = (): HTMLElement => screen.getByRole('button', { name: /Drop a CSV file here/i })

  // A browser hands a drop event a DataTransfer whose files is a FileList. fireEvent does not
  // build one from an array, so the shape is written out here instead of guessed at.
  function dropped(files: File[]) {
    return { dataTransfer: { files, items: [], types: [] } }
  }

  it('has one short accessible name that matches its visible text', () => {
    renderEmpty()

    const zone = screen.getByRole('button', {
      name: 'Drop a CSV file here, or press Enter to choose a file',
    })
    expect(zone.textContent?.trim()).toBe('Drop a CSV file here, or press Enter to choose a file')
  })

  it('keeps the accessible name equal to its visible text once a file is open', async () => {
    const harness = setup()

    await harness.upload('id,name\n1,Ada\n', 'staff.csv')

    expect(dropZone()).toHaveAccessibleName(
      'Drop a CSV file here, or press Enter to choose a file staff.csv',
    )
  })

  it('opens the file picker from the keyboard', () => {
    const harness = setup()
    const zone = dropZone()
    expect(zone.getAttribute('tabindex')).toBe('0')

    const open = vi.spyOn(screen.getByLabelText('Choose a CSV file'), 'click').mockImplementation(() => {})

    fireEvent.keyDown(zone, { key: 'Enter' })
    fireEvent.keyDown(zone, { key: ' ' })
    expect(open).toHaveBeenCalledTimes(2)

    open.mockRestore()
    expect(harness.session().bytes).toBeNull()
  })

  it('imports the bytes of a dropped file', async () => {
    const harness = setup()
    const file = new File([encode('id,city\n1,Oslo\n').slice()], 'dropped.csv', { type: 'text/csv' })

    await act(async () => {
      fireEvent.drop(dropZone(), dropped([file]))
    })
    await harness.waitForResult()

    expect(harness.session().fileName).toBe('dropped.csv')
    expect(harness.headerCells()).toEqual(['id', 'city'])
    expect(screen.getByRole('region', { name: 'Import summary' })).toHaveTextContent('dropped.csv')
  })

  it('ignores a drop that carries no file', async () => {
    const harness = setup()

    await act(async () => {
      fireEvent.drop(dropZone(), dropped([]))
    })

    expect(harness.session().bytes).toBeNull()
    expect(screen.queryByLabelText('Delimiter')).toBeNull()
  })
})

describe('import screen table preview', () => {
  it('labels header cells with the display names from columnDisplayNames', async () => {
    const harness = setup()

    await harness.upload('id,Name,Name,city\n1,Ada,Lovelace,London\n')

    expect(harness.headerCells()).toEqual(['id', 'Name', 'Name (2)', 'city'])
  })

  it('marks added and header-less columns with words as well as styling', async () => {
    const harness = setup()

    await harness.upload('id,name,\n1,A,extra,more\n2,B\n')

    expect(screen.getByText('Added')).toBeInTheDocument()
    expect(screen.getByText('No header')).toBeInTheDocument()
    expect(screen.getByRole('table')).toHaveTextContent('Extra 1')
  })

  it('previews the first 100 data rows and states the total', async () => {
    const rows = Array.from({ length: 150 }, (_, index) => `${index},value ${index}`).join('\n')
    const harness = setup()

    await harness.upload(`id,name\n${rows}\n`)

    expect(screen.getByRole('table').querySelectorAll('tbody tr')).toHaveLength(100)
    expect(screen.getByText('Showing 100 of 150 rows')).toBeInTheDocument()
  })

  it('pages through the preview while keeping the exact total', async () => {
    const rows = Array.from({ length: 150 }, (_, index) => `${index},value ${index}`).join('\n')
    const harness = setup()

    await harness.upload(`id,name\n${rows}\n`)

    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))

    expect(screen.getByRole('table').querySelectorAll('tbody tr')).toHaveLength(50)
    expect(screen.getByText('Showing 50 of 150 rows')).toBeInTheDocument()
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
    expect(screen.getByRole('table')).toHaveTextContent('value 100')

    fireEvent.click(screen.getByRole('button', { name: 'Previous' }))

    expect(screen.getByRole('table').querySelectorAll('tbody tr')).toHaveLength(100)
    expect(screen.getByText('Showing 100 of 150 rows')).toBeInTheDocument()
    expect(screen.getByRole('table')).toHaveTextContent('value 0')
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()
  })

  it('reveals hidden characters on request without touching the data', async () => {
    const harness = setup()

    await harness.upload(`id,note\n1," padded${LF}next"\n2,"a${TAB}b"\n`)
    const before = harness.rows()

    const toggle = screen.getByRole('button', { name: 'Show hidden characters' })
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(harness.tableText()).toContain(` padded${LF}next`)
    expect(harness.tableText()).toContain(`a${TAB}b`)

    fireEvent.click(toggle)

    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(harness.tableText()).toContain(`${SPACE_DOT}padded${RETURN}next`)
    expect(harness.tableText()).toContain(`a${ARROW}b`)
    expect(harness.rows()).toEqual(before)

    fireEvent.click(screen.getByRole('button', { name: 'Hide hidden characters' }))
    expect(harness.tableText()).toContain(` padded${LF}next`)
    expect(harness.rows()).toEqual(before)
  })

  it('renders markup-shaped cells as text and creates no img, script, or link', async () => {
    const harness = setup()

    await harness.upload(HTML_LIKE_CELLS)

    expect(harness.container.querySelector('img')).toBeNull()
    expect(harness.container.querySelector('script')).toBeNull()
    expect(harness.container.querySelectorAll('a')).toHaveLength(0)
    expect(harness.tableText()).toContain('<img src=x onerror=alert(1)>')
    expect(harness.tableText()).toContain('<script>alert(1)</script>')
    expect(harness.tableText()).toContain('javascript:alert(1)')
    expect(harness.tableText()).toContain('[Tabelform](https://example.com/privacy)')
  })

  it('keeps the table inside its own scrollable region', async () => {
    const harness = setup()

    await harness.upload('a,b\n1,2\n')

    expect(screen.getByRole('region', { name: 'Table preview' })).toContainElement(screen.getByRole('table'))
  })
})

describe('import screen summary', () => {
  it('names the file, its size, the counts, and the settings used', async () => {
    const harness = setup()
    const bytes = encode('id;name\n1;Ada\n2;Grace\n')

    await harness.uploadBytes('staff.csv', bytes)

    const summary = screen.getByRole('region', { name: 'Import summary' })
    expect(summary).toHaveTextContent('staff.csv')
    expect(summary).toHaveTextContent(`${bytes.byteLength} bytes`)
    expect(summary).toHaveTextContent('2 records')
    expect(summary).toHaveTextContent('2 columns')
    expect(summary).toHaveTextContent('semicolon')
    expect(summary).toHaveTextContent('detected by Tabelform')
    expect(summary).toHaveTextContent('UTF-8')
  })

  it('lists the records above the header in a collapsed disclosure', async () => {
    const harness = setup()

    await harness.upload('title block\ndate stamp\nid,name\n1,Ada\n', 'report.csv')
    await harness.setHeaderRow('3')

    const disclosure = screen.getByRole('button', { name: /ignored records \(2\)/i })
    expect(disclosure.getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(disclosure)

    expect(disclosure.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('title block')).toBeInTheDocument()
    expect(screen.getByText('date stamp')).toBeInTheDocument()
  })

  it('points the ignored-records disclosure at the list it toggles', async () => {
    const harness = setup()

    await harness.upload('title\nid,name\n1,Ada\n', 'report.csv')
    await harness.setHeaderRow('2')

    const disclosure = screen.getByRole('button', { name: /ignored records \(1\)/i })
    expect(disclosure.getAttribute('aria-controls')).toBe('ignored-records')
    expect(document.getElementById('ignored-records')).toBeNull()

    fireEvent.click(disclosure)

    const list = document.getElementById('ignored-records')
    expect(list).not.toBeNull()
    expect(list).toHaveTextContent('title')
  })
})

describe('import screen warnings', () => {
  it('groups warnings by code and shortens a long record list', async () => {
    const short = Array.from({ length: 15 }, () => '1').join('\n')
    const harness = setup()

    await harness.upload(`id,name,city\n${short}\n`)

    const group = screen.getByRole('article', { name: 'Rows shorter than the header' })
    expect(group).toHaveTextContent('15 data row(s) had fewer cells than the header')
    expect(group.querySelectorAll('li')).toHaveLength(10)
    expect(group).toHaveTextContent('Record 10')
    expect(screen.getByText('and 5 more')).toBeInTheDocument()
  })

  it('reports how many columns were added for cells wider than the header', async () => {
    const harness = setup()

    await harness.upload('id,name\n1,A,extra,more\n')

    const group = screen.getByRole('article', { name: 'Columns added for extra cells' })
    expect(group).toHaveTextContent('Columns added: 2')
    expect(group).toHaveTextContent('Columns: 3, 4')
  })

  it('names the columns a header warning is about', async () => {
    const harness = setup()

    await harness.upload('id,Name,Name,\n1,A,B,C\n')

    expect(screen.getByRole('article', { name: 'Duplicate header names' })).toHaveTextContent('Columns: 2, 3')
    expect(screen.getByRole('article', { name: 'Columns without a header' })).toHaveTextContent('Columns: 4')
  })

  it('shows no warnings panel for a clean import', async () => {
    const harness = setup()

    await harness.upload('id,name\n1,Ada\n')

    expect(screen.queryByRole('region', { name: 'Warnings' })).toBeNull()
  })
})

describe('import screen errors', () => {
  it('explains a failed import and offers recovery actions', async () => {
    const harness = setup()

    await harness.upload('id,name\n1,"oops\n')

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('The file could not be read as CSV.')
    expect(alert).toHaveTextContent('record 2')
    expect(alert).toHaveTextContent('MissingQuotes')
    expect(screen.getByRole('button', { name: 'Try a different delimiter' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try another encoding' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Choose another file' })).toBeInTheDocument()
  })

  it('moves focus to the encoding control when its recovery action is used', async () => {
    const harness = setup()

    await harness.upload('id,name\n1,"oops\n')
    fireEvent.click(screen.getByRole('button', { name: 'Try another encoding' }))

    expect(screen.getByLabelText('Encoding')).toHaveFocus()
  })

  it('moves focus to the delimiter control when its recovery action is used', async () => {
    const harness = setup()

    await harness.upload('id,name\n1,"oops\n')
    fireEvent.click(screen.getByRole('button', { name: 'Try a different delimiter' }))

    expect(screen.getByLabelText('Delimiter')).toHaveFocus()
  })

  it('moves focus to the file input when its recovery action is used', async () => {
    const harness = setup()

    await harness.upload('id,name\n1,"oops\n')
    const input = screen.getByLabelText('Choose a CSV file')
    const open = vi.spyOn(input, 'click').mockImplementation(() => {})

    fireEvent.click(screen.getByRole('button', { name: 'Choose another file' }))

    expect(open).toHaveBeenCalledTimes(1)
    expect(input).toHaveFocus()
    open.mockRestore()
  })

  it('keeps the settings and the download available while an import has failed', async () => {
    const harness = setup()

    await harness.upload('id,name\n1,"oops\n', 'broken.csv')

    expect(screen.getByLabelText('Delimiter')).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Download original file' })).toBeEnabled()
  })
})

describe('import screen settings', () => {
  it('re-imports on a settings change without touching the retained bytes', async () => {
    const harness = setup()

    await harness.uploadBytes('staff.csv', encode('id;name\n1;Ada\n2;Grace\n'))
    expect(harness.headerCells()).toEqual(['id', 'name'])

    const retained = harness.session().bytes
    const snapshot = Array.from(retained ?? new Uint8Array())

    await harness.setDelimiter(',')
    expect(harness.headerCells()).toEqual(['id;name'])
    expect(harness.session().bytes).toBe(retained)
    expect(Array.from(harness.session().bytes ?? new Uint8Array())).toEqual(snapshot)

    await harness.setDelimiter('auto')
    expect(harness.headerCells()).toEqual(['id', 'name'])
  })

  it('re-decodes the retained bytes when the encoding changes', async () => {
    const harness = setup()
    const prefix = encode('id,city\n1,Z')
    const latin = new Uint8Array(prefix.length + 6)
    latin.set(prefix)
    latin[prefix.length] = 0xfc
    latin.set(encode('rich\n'), prefix.length + 1)

    await harness.uploadBytes('latin.csv', latin)
    expect(harness.tableText()).toContain(`Z${REPLACEMENT}rich`)

    await harness.setEncoding('windows-1252')
    expect(harness.tableText()).toContain(`Z${U_GRAVE}rich`)
    expect(harness.rows()).toEqual([['1', `Z${U_GRAVE}rich`]])
  })

  it('re-imports when the header row changes', async () => {
    const harness = setup()

    await harness.upload('title\nid,name\n1,Ada\n')
    expect(harness.headerCells()[0]).toBe('title')

    await harness.setHeaderRow('2')
    expect(harness.headerCells()).toEqual(['id', 'name'])
  })

  it('offers auto-detect with the four delimiters and all three encodings', async () => {
    const harness = setup()

    await harness.upload('id,name\n1,Ada\n')

    expect(harness.optionLabels('Delimiter')).toEqual(['Auto-detect', 'Comma', 'Semicolon', 'Tab', 'Pipe'])
    expect(screen.getByLabelText('Delimiter')).toHaveValue('auto')
    expect(harness.optionLabels('Encoding')).toEqual([
      'UTF-8',
      'Windows-1252',
      'ISO-8859-1 (decodes as Windows-1252)',
    ])
    expect(screen.getByLabelText('Encoding')).toHaveValue('utf-8')
  })
})

describe('import screen original download', () => {
  const blobs = new Map<string, Blob>()
  let createObjectURL: (blob: Blob) => string
  let revokeObjectURL: (url: string) => void

  beforeEach(() => {
    blobs.clear()
    createObjectURL = (blob: Blob) => {
      const url = `blob:mock/${blobs.size + 1}`
      blobs.set(url, blob)
      return url
    }
    revokeObjectURL = (url: string) => {
      blobs.delete(url)
    }
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: createObjectURL })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revokeObjectURL })
  })

  afterEach(() => {
    // Unmount while the URL mocks still exist: cleanup revokes the retained object URL.
    cleanup()
    Reflect.deleteProperty(URL, 'createObjectURL')
    Reflect.deleteProperty(URL, 'revokeObjectURL')
  })

  it('downloads bytes identical to the uploaded file under the same name', async () => {
    const harness = setup()
    const text = 'id,name\n1,Ada\n'

    await harness.upload(text, 'staff.csv')
    fireEvent.click(screen.getByRole('button', { name: 'Download original file' }))

    const blob = [...blobs.values()][0]
    expect(blob).toBeInstanceOf(Blob)
    if (blob === undefined) throw new Error('the page created no object URL')
    expect(Array.from(new Uint8Array(await blob.arrayBuffer()))).toEqual(Array.from(encode(text)))
  })

  it('keeps the anchor and object URL alive immediately after the click', async () => {
    const harness = setup()

    await harness.upload('id,name\n1,Ada\n', 'staff.csv')
    fireEvent.click(screen.getByRole('button', { name: 'Download original file' }))

    const links = document.querySelectorAll<HTMLAnchorElement>('a[download]')
    expect(links).toHaveLength(1)
    const link = links[0]
    if (link === undefined) throw new Error('the page left no download anchor in the document')
    expect(link.download).toBe('staff.csv')
    expect(blobs.size).toBe(1)
    expect(blobs.has(link.getAttribute('href') ?? '')).toBe(true)
  })
})
