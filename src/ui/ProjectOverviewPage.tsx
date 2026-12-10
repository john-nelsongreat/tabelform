import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'

import type { Project, ProjectActivity, ProjectDataset } from '../core/projects/model'
import { BTN_DANGER, BTN_SECONDARY, CARD, LINK } from './styles'
import { useProjectStore } from './projects/project-store-context'

export function ProjectOverviewPage() {
  const { projectId } = useParams<{ projectId: string }>()
  const { repository, refresh } = useProjectStore()
  const [project, setProject] = useState<Project | null>(null)
  const [datasets, setDatasets] = useState<ProjectDataset[]>([])
  const [activity, setActivity] = useState<ProjectActivity[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [removingDatasetId, setRemovingDatasetId] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    async function load() {
      if (repository === null || projectId === undefined) {
        setError('Project storage is unavailable or the project link is invalid.')
        setLoading(false)
        return
      }
      setLoading(true)
      try {
        const [nextProject, nextDatasets, nextActivity] = await Promise.all([
          repository.getProject(projectId),
          repository.listDatasets(projectId),
          repository.listActivity(projectId, 20),
        ])
        if (!active) return
        setProject(nextProject)
        setDatasets(nextDatasets)
        setActivity(nextActivity)
        setError(nextProject === null ? 'This project could not be found.' : null)
      } catch (cause) {
        if (!active) return
        setError(cause instanceof Error ? cause.message : 'Project details could not be loaded.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [repository, projectId])

  async function archive() {
    if (repository === null || project === null) return
    try {
      await repository.archiveProject(project.id)
      const [nextProject, nextActivity] = await Promise.all([
        repository.getProject(project.id),
        repository.listActivity(project.id, 20),
      ])
      setProject(nextProject)
      setActivity(nextActivity)
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The project could not be archived.')
    }
  }

  async function restore() {
    if (repository === null || project === null) return
    try {
      await repository.restoreProject(project.id)
      const [nextProject, nextActivity] = await Promise.all([
        repository.getProject(project.id),
        repository.listActivity(project.id, 20),
      ])
      setProject(nextProject)
      setActivity(nextActivity)
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The project could not be restored.')
    }
  }

  async function removeDataset(dataset: ProjectDataset) {
    if (repository === null || project === null) return
    const confirmed = window.confirm(
      `Remove “${dataset.name}” from this project? Its original source file will remain stored in the project.`,
    )
    if (!confirmed) return
    setRemovingDatasetId(dataset.id)
    try {
      const removed = await repository.removeDatasetReference(project.id, dataset.id)
      if (removed) {
        const [nextDatasets, nextActivity, nextProject] = await Promise.all([
          repository.listDatasets(project.id),
          repository.listActivity(project.id, 20),
          repository.getProject(project.id),
        ])
        setDatasets(nextDatasets)
        setActivity(nextActivity)
        setProject(nextProject)
        await refresh()
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The dataset could not be removed from this project.')
    } finally {
      setRemovingDatasetId(null)
    }
  }

  return (
    <section className="flex max-w-5xl flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to="/projects" className={LINK}>← All projects</Link>
        {project !== null && project.archivedAt === null && (
          <Link to={`/import?projectId=${encodeURIComponent(project.id)}`} className={BTN_SECONDARY}>
            Import CSV to project
          </Link>
        )}
      </div>
      {loading ? (
        <p role="status" className="text-sm text-ink-muted">Loading project…</p>
      ) : project === null ? (
        error !== null ? (
          <div role="alert" className="rounded-md border border-danger-border bg-danger-bg p-4 text-sm text-danger">
            {error}
            <p className="mt-2"><Link to="/projects" className={LINK}>Return to projects</Link></p>
          </div>
        ) : null
      ) : (
        <>
          {error !== null && (
            <div role="alert" className="rounded-md border border-danger-border bg-danger-bg p-4 text-sm text-danger">
              {error}
            </div>
          )}
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight text-ink">{project.name}</h1>
              <p className="text-sm text-ink-muted">{project.description || 'No project description.'}</p>
              {project.archivedAt !== null && <p className="text-sm font-medium text-warning">This project is archived.</p>}
            </div>
            {project.archivedAt === null ? (
              <button type="button" className={BTN_SECONDARY} onClick={() => void archive()}>Archive project</button>
            ) : (
              <button type="button" className={BTN_SECONDARY} onClick={() => void restore()}>Restore project</button>
            )}
          </header>

          <section className="flex flex-col gap-3" aria-labelledby="datasets-heading">
            <div className="flex items-center justify-between gap-3">
              <h2 id="datasets-heading" className="text-lg font-semibold text-ink">Datasets</h2>
              <span className="text-sm text-ink-muted">{datasets.length} saved</span>
            </div>
            {datasets.length === 0 ? (
              <div className={CARD}>
                <p className="font-medium text-ink">No datasets in this project yet.</p>
                <p className="mt-1 text-sm text-ink-muted">Import a CSV to add the first dataset to this project.</p>
              </div>
            ) : (
              <ul className="flex flex-col gap-2">
                {datasets.map((dataset) => (
                  <li key={dataset.id} id={`dataset-${dataset.id}`} className={CARD}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="font-medium text-ink">{dataset.name}</p>
                        <p className="text-xs text-ink-muted">Version {dataset.version} · Added {new Date(dataset.createdAt).toLocaleDateString()}</p>
                      </div>
                      <button
                        type="button"
                        className={BTN_DANGER}
                        disabled={removingDatasetId !== null || project.archivedAt !== null}
                        aria-label={`Remove ${dataset.name} from project`}
                        onClick={() => void removeDataset(dataset)}
                      >
                        {removingDatasetId === dataset.id ? 'Removing…' : 'Remove from project'}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="flex flex-col gap-3" aria-labelledby="activity-heading">
            <h2 id="activity-heading" className="text-lg font-semibold text-ink">Recent activity</h2>
            {activity.length === 0 ? (
              <div className={CARD}><p className="text-sm text-ink-muted">No activity recorded yet.</p></div>
            ) : (
              <ol className="flex flex-col gap-2">
                {activity.map((item) => (
                  <li key={item.id} className={CARD}>
                    {item.datasetId !== null && datasets.some((dataset) => dataset.id === item.datasetId) ? (
                      <Link to={`#dataset-${item.datasetId}`} className={LINK}>{item.summary}</Link>
                    ) : (
                      <p className="text-sm text-ink">{item.summary}</p>
                    )}
                    <time className="text-xs text-ink-muted" dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section className="grid gap-3 sm:grid-cols-2" aria-label="Project workspace sections">
            {['Saved analyses', 'Dashboards', 'Reports', 'Workflows'].map((label) => (
              <div key={label} className={CARD}>
                <h2 className="font-semibold text-ink">{label}</h2>
                <p className="mt-1 text-sm text-ink-muted">Nothing saved yet.</p>
              </div>
            ))}
          </section>
        </>
      )}
    </section>
  )
}
