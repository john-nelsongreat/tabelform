import { Link, useNavigate } from 'react-router-dom'

import { SampleDataBlock } from './sample-data'

export function Home() {
  const navigate = useNavigate()
  return (
    <section className="flex flex-col gap-4">
      <h1 tabIndex={-1} className="text-4xl font-semibold tracking-tight text-slate-900">
        CleanSheet
      </h1>
      <p className="text-slate-600">
        In development &mdash; CSV import, cleaning, recipes and export work; polish and
        deployment are still in progress.
      </p>
      <p className="text-slate-600">
        <Link
          to="/import"
          className="rounded-sm font-medium text-slate-900 underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
        >
          Import a CSV
        </Link>
      </p>
      <p className="text-slate-600">
        <Link
          to="/recipes"
          className="rounded-sm font-medium text-slate-900 underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
        >
          Saved recipes
        </Link>
      </p>
      <SampleDataBlock onOpened={() => navigate('/import')} />
    </section>
  )
}
