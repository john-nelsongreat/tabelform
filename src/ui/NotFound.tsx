import { Link } from 'react-router-dom'

export function NotFound() {
  return (
    <section className="flex flex-col gap-4">
      <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight text-slate-900">
        Page not found
      </h1>
      <p className="text-slate-600">
        That route does not exist. <Link to="/" className="underline">Back to CleanSheet</Link>.
      </p>
    </section>
  )
}
