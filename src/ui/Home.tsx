import { Link, useNavigate } from 'react-router-dom'

import { SampleDataBlock } from './sample-data'
import { useProjectStore } from './projects/project-store-context'

export function Home() {
  const navigate = useNavigate()
  const { projects, loading } = useProjectStore()
  const recentProjects = projects.filter((project) => project.archivedAt === null).slice(0, 3)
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
      {!loading && recentProjects.length > 0 && (
        <section aria-labelledby="recent-projects-heading" className="flex flex-col gap-2">
          <h2 id="recent-projects-heading" className="text-lg font-semibold text-ink">Recent projects</h2>
          <ul className="flex flex-col gap-2">
            {recentProjects.map((project) => (
              <li key={project.id}>
                <Link
                  to={`/projects/${project.id}`}
                  className="rounded-sm font-medium text-ink underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                >
                  {project.name}
                </Link>
                <span className="ml-2 text-xs text-ink-muted">
                  Updated {new Date(project.updatedAt).toLocaleDateString()}
                </span>
              </li>
            ))}
          </ul>
          <Link
            to="/projects"
            className="text-sm font-medium text-ink-muted underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            View all projects
          </Link>
        </section>
      )}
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
          to="/excel"
          className="rounded-sm font-medium text-ink underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          Preview an Excel worksheet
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
