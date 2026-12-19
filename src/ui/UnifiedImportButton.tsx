import { useRef, useState, type ChangeEvent } from 'react'
import { FileUp } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'

import { BTN_PRIMARY } from './styles'

const ACCEPTED_IMPORT_TYPES = '.csv,.txt,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

function extensionOf(fileName: string): string {
  const separator = fileName.lastIndexOf('.')
  return separator < 0 ? '' : fileName.slice(separator).toLowerCase()
}

/** One format-neutral entry point; the existing CSV and XLSX engines stay separate. */
export function UnifiedImportButton() {
  const inputRef = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const location = useLocation()
  const [error, setError] = useState<string | null>(null)

  function onChange(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file === undefined) return

    const extension = extensionOf(file.name)
    const projectId = new URLSearchParams(location.search).get('projectId')
    const params = new URLSearchParams()
    if (projectId !== null) params.set('projectId', projectId)
    const suffix = params.size > 0 ? `?${params.toString()}` : ''

    if (extension === '.csv' || extension === '.txt') {
      setError(null)
      navigate(`/import${suffix}`, { state: { importFile: file } })
      return
    }
    if (extension === '.xlsx') {
      setError(null)
      navigate(`/excel${suffix}`, { state: { importFile: file } })
      return
    }
    setError('Unsupported file type. Choose a CSV (.csv or .txt) or Excel workbook (.xlsx).')
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_IMPORT_TYPES}
        aria-label="Choose a CSV or Excel file"
        className="sr-only"
        onChange={onChange}
      />
      <button type="button" className={BTN_PRIMARY} onClick={() => inputRef.current?.click()}>
        <FileUp aria-hidden className="h-4 w-4" />
        Import
      </button>
      {error !== null && <p role="alert" className="max-w-xs text-right text-sm text-danger">{error}</p>}
    </div>
  )
}
