import { useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent, type RefObject } from 'react'

import { FOCUS_RING, PROSE } from './styles'

interface FileChooserProps {
  /** Shown inside the drop zone once a file is open. */
  fileName: string | null
  onFile: (file: File) => void
  /** Lets the parent trigger the picker (for example from a recovery button). */
  inputRef?: RefObject<HTMLInputElement | null>
  disabled?: boolean
}

export function FileChooser({ fileName, onFile, inputRef, disabled = false }: FileChooserProps) {
  const ownInput = useRef<HTMLInputElement>(null)
  const fileInput = inputRef ?? ownInput
  const [isDragging, setIsDragging] = useState(false)

  function onFileChange(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!disabled && file !== undefined) onFile(file)
  }

  function onDrop(event: DragEvent<HTMLElement>): void {
    event.preventDefault()
    setIsDragging(false)
    if (disabled) return
    const file = event.dataTransfer.files[0]
    if (file !== undefined) onFile(file)
  }

  function onDropZoneKeys(event: KeyboardEvent<HTMLElement>): void {
    if (!disabled && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault()
      fileInput.current?.click()
    }
  }

  return (
    <>
      {/* The name comes from the visible text so it always matches, including the file
          name once a file is open. */}
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
        onClick={() => { if (!disabled) fileInput.current?.click() }}
        onDragOver={(event) => {
          event.preventDefault()
          setIsDragging(true)
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={onDrop}
        onKeyDown={onDropZoneKeys}
        className={`flex flex-col items-center gap-2 rounded-lg border-2 border-dashed px-4 py-8 text-center ${FOCUS_RING} ${disabled ? 'cursor-not-allowed opacity-60' : ''} ${
          isDragging ? 'border-control-border bg-surface-muted' : 'border-line-strong'
        }`}
      >
        <p className={`text-sm ${PROSE}`}>Drop a CSV file here, or press Enter to choose a file</p>
        {fileName !== null && <p className="text-sm font-medium text-ink">{fileName}</p>}
      </div>

      <label htmlFor="csv-file" className="text-sm font-medium text-ink">
        Choose a CSV file
      </label>
      <input
        id="csv-file"
        ref={fileInput}
        type="file"
        accept=".csv,.txt,text/csv"
        onChange={onFileChange}
        disabled={disabled}
        className={`block min-h-[var(--cs-control-h-compact)] w-full text-sm text-ink file:mr-3 file:rounded-md file:border-0 file:bg-brand file:px-3 file:py-1.5 file:text-sm file:text-on-brand ${FOCUS_RING}`}
      />
    </>
  )
}
