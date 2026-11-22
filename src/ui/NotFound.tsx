import { Link } from 'react-router-dom'

export function NotFound() {
  return (
    <section className="flex max-w-2xl flex-col gap-4">
      <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight text-ink">
        Page not found
      </h1>
      <p className="text-ink-muted">
        That route does not exist. <Link to="/" className="underline">Back to CleanSheet</Link>.
      </p>
    </section>
  )
}
