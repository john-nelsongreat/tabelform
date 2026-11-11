import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'

const ERROR_TITLE = 'Error - CleanSheet'

interface ErrorScreenProps {
  error: Error
  /** Test seam: replace the page reload action. */
  onReload?: () => void
}

export function ErrorScreen({ error, onReload }: ErrorScreenProps) {
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    document.title = ERROR_TITLE
    heading.current?.focus()
  }, [])

  const reload = onReload ?? (() => window.location.reload())

  return (
    <section data-error-screen className="flex flex-col gap-4">
      <h1
        ref={heading}
        tabIndex={-1}
        className="text-3xl font-semibold tracking-tight text-slate-900 focus:outline-none"
      >
        Something went wrong
      </h1>
      <p className="text-slate-700">
        CleanSheet could not show this page. Your files never left this device.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={reload}
          className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
        >
          Reload the page
        </button>
        <Link
          to="/"
          className="rounded-md border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
        >
          Go to Home
        </Link>
      </div>
      <details className="rounded-lg border border-slate-200 p-3 text-sm text-slate-700">
        <summary className="cursor-pointer font-medium text-slate-900">Technical details</summary>
        <pre className="mt-2 whitespace-pre-wrap break-words">{error.message}</pre>
      </details>
    </section>
  )
}
