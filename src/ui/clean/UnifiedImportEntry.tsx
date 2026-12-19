import { useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { detectFormat } from '../../core/import/detect-format'
import { readFileBytes } from '../../core/import/read-file'
import { nextRevision } from '../../compute/revisions'
import { useComputeEngine } from '../compute/compute-engine-context'
import { useImportSession } from '../import-session-context'
import { BTN_PRIMARY } from '../styles'

const CSV_SETTINGS = { encoding: 'utf-8' as const, headerRecordIndex: 1 }

export function UnifiedImportEntry() {
  const inputRef = useRef<HTMLInputElement>(null)
  const requestRef = useRef(0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const engine = useComputeEngine()
  const { adoptImport } = useImportSession()
  const navigate = useNavigate()
  const location = useLocation()

  async function selectFile(file: File): Promise<void> {
    const request = ++requestRef.current
    setBusy(true)
    setMessage(null)
    try {
      const bytes = await readFileBytes(file)
      if (request !== requestRef.current) return
      const extension = file.name.includes('.') ? `.${file.name.split('.').pop()!.toLowerCase()}` : null
      const detected = detectFormat(bytes, extension, file.type || null)
      if (detected.format === 'csv') {
        const revision = nextRevision()
        const result = await engine.import({ revision, bytes, settings: CSV_SETTINGS })
        if (request !== requestRef.current) return
        if (!result.ok) {
          setMessage(result.errors.map((error) => error.message).join(' '))
          return
        }
        adoptImport({
          fileName: file.name,
          bytes,
          sizeBytes: bytes.byteLength,
          settings: { delimiter: 'auto', encoding: 'utf-8', headerRecordIndex: 1 },
          result,
          revision,
        })
        const params = new URLSearchParams(location.search)
        params.set('unified', '1')
        navigate(`/import?${params.toString()}`)
        return
      }
      if (detected.format === 'xlsx') {
        const params = new URLSearchParams(location.search)
        params.set('unified', '1')
        navigate(`/excel?${params.toString()}`, { state: { unifiedImportFile: file } })
        return
      }
      setMessage(
        detected.format === 'empty'
          ? 'The selected file is empty.'
          : detected.format === 'encrypted'
            ? 'Encrypted workbooks are not supported.'
            : detected.format === 'unsupported'
              ? 'This workbook uses an unsupported ZIP64 structure.'
              : detected.format === 'corrupt'
                ? 'The selected workbook package is damaged or incomplete.'
                : 'Unsupported file type. Choose a CSV file or a supported Excel workbook (.xlsx).',
      )
    } catch (cause) {
      if (request === requestRef.current) setMessage(cause instanceof Error ? cause.message : 'The selected file could not be read.')
    } finally {
      if (request === requestRef.current) setBusy(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <input
        ref={inputRef}
        type="file"
        accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        aria-label="Choose a CSV or Excel workbook"
        className="sr-only"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          if (file) void selectFile(file)
        }}
      />
      <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => inputRef.current?.click()}>
        {busy ? 'Importing…' : 'Import'}
      </button>
      {message !== null && <p role="alert" className="max-w-md text-right text-sm text-danger">{message}</p>}
      <p role="status" aria-label="Import validation status" aria-live="polite" className="sr-only">{busy ? 'Validating selected file before replacing the active dataset.' : ''}</p>
    </div>
  )
}
