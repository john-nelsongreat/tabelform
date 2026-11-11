import { useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent, type RefObject } from 'react'

interface FileChooserProps {
  /** Shown inside the drop zone once a file is open. */
  fileName: string | null
  onFile: (file: File) => void
  /** Lets the parent trigger the picker (for example from a recovery button). */
  inputRef?: RefObject<HTMLInputElement | null>
}

export function FileChooser({ fileName, onFile, inputRef }: FileChooserProps) {
  const ownInput = useRef<HTMLInputElement>(null)
  const fileInput = inputRef ?? ownInput
  const [isDragging, setIsDragging] = useState(false)

  function onFileChange(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file !== undefined) onFile(file)
  }

  function onDrop(event: DragEvent<HTMLElement>): void {
    event.preventDefault()
    setIsDragging(false)
    const file = event.dataTransfer.files[0]
    if (file !== undefined) onFile(file)
  }

  function onDropZoneKeys(event: KeyboardEvent<HTMLElement>): void {
    if (event.key === 'Enter' || event.key === ' ') {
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
        tabIndex={0}
        onClick={() => fileInput.current?.click()}
        onDragOver={(event) => {
          event.preventDefault()
          setIsDragging(true)
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={onDrop}
        onKeyDown={onDropZoneKeys}
        className={`flex flex-col items-center gap-2 rounded-lg border-2 border-dashed px-4 py-8 text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 ${
          isDragging ? 'border-slate-600 bg-slate-50' : 'border-slate-300'
        }`}
      >
        <p className="text-sm text-slate-700">Drop a CSV file here, or press Enter to choose a file</p>
        {fileName !== null && <p className="text-sm font-medium text-slate-900">{fileName}</p>}
      </div>

      <label htmlFor="csv-file" className="text-sm font-medium text-slate-700">
        Choose a CSV file
      </label>
      <input
        id="csv-file"
        ref={fileInput}
        type="file"
        accept=".csv,.txt,text/csv"
        onChange={onFileChange}
        className="block w-full text-sm text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-slate-900 file:px-3 file:py-1.5 file:text-sm file:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
      />
    </>
  )
}
