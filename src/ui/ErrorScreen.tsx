import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'

import { BTN_PRIMARY, BTN_SECONDARY, PROSE } from './styles'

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
        className="text-3xl font-semibold tracking-tight text-ink focus:outline-none"
      >
        Something went wrong
      </h1>
      <p className={PROSE}>
        CleanSheet could not show this page. Your files never left this device.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={reload}
          className={BTN_PRIMARY}
        >
          Reload the page
        </button>
        <Link
          to="/"
          className={BTN_SECONDARY}
        >
          Go to Home
        </Link>
      </div>
      <details className="rounded-lg border border-line p-3 text-sm text-ink">
        <summary className="cursor-pointer font-medium text-ink">Technical details</summary>
        <pre className="mt-2 whitespace-pre-wrap break-words">{error.message}</pre>
      </details>
    </section>
  )
}
