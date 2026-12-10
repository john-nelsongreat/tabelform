import { Link, useNavigate } from 'react-router-dom'

import { SampleDataBlock } from './sample-data'

export function Home() {
  const navigate = useNavigate()
  return (
    <section className="flex max-w-2xl flex-col gap-4">
      <h1 tabIndex={-1} className="text-4xl font-semibold tracking-tight text-ink">
        Tabelform
      </h1>
      <p className="text-ink-muted">
        CSV import, cleaning, recipes and export all work. Everything runs in your browser
        &mdash; your files are never uploaded.
      </p>
      <p className="text-ink-muted">
        <Link
          to="/projects"
          className="rounded-sm font-medium text-ink underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          Projects
        </Link>
      </p>
      <p className="text-ink-muted">
        <Link
          to="/import"
          className="rounded-sm font-medium text-ink underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          Import a CSV
        </Link>
      </p>
      <p className="text-ink-muted">
        <Link
          to="/recipes"
          className="rounded-sm font-medium text-ink underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          Saved recipes
        </Link>
      </p>
      <SampleDataBlock onOpened={() => navigate('/import')} />
    </section>
  )
}
