import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import { ProjectRepositoryError } from '../core/projects/repository'
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY, CARD, FIELD, FOCUS_RING } from './styles'
import { useProjectStore } from './projects/project-store-context'

export function ProjectsPage() {
  const navigate = useNavigate()
  const { repository, projects, loading, error, refresh } = useProjectStore()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [creating, setCreating] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')

  const visibleProjects = projects.filter((project) => showArchived || project.archivedAt === null)

  async function onCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (repository === null) return
    setCreating(true)
    setFormError(null)
    try {
      const project = await repository.createProject({ name, description })
      setName('')
      setDescription('')
      await refresh()
      navigate(`/projects/${project.id}`)
    } catch (cause) {
      setFormError(cause instanceof ProjectRepositoryError ? cause.message : 'The project could not be created.')
    } finally {
      setCreating(false)
    }
  }

  async function renameProject(event: FormEvent<HTMLFormElement>, projectId: string) {
    event.preventDefault()
    if (repository === null) return
    try {
      await repository.updateProject(projectId, { name: editingName })
      setEditingProjectId(null)
      setEditingName('')
      setFormError(null)
      await refresh()
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'The project could not be renamed.')
    }
  }

  async function archiveProject(projectId: string) {
    if (repository === null) return
    try {
      await repository.archiveProject(projectId)
      await refresh()
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'The project could not be archived.')
    }
  }


  async function restoreProject(projectId: string) {
    if (repository === null) return
    try {
      await repository.restoreProject(projectId)
      await refresh()
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'The project could not be restored.')
    }
  }

  async function deleteProject(projectId: string, projectName: string) {
    if (repository === null) return
    const confirmed = window.confirm(
      `Permanently delete “${projectName}” and all files, datasets and activity stored in it? This cannot be undone.`,
    )
    if (!confirmed) return
    try {
      await repository.deleteProject(projectId)
      await refresh()
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'The project could not be deleted.')
    }
  }

  return (
    <section className="flex max-w-4xl flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight text-ink">Projects</h1>
          <p className="text-sm text-ink-muted">Organize datasets and analysis in persistent local workspaces.</p>
        </div>
        <Link to="/" className={BTN_SECONDARY}>Back to home</Link>
      </header>

      <section className={CARD} aria-labelledby="create-project-heading">
        <h2 id="create-project-heading" className="mb-3 text-lg font-semibold text-ink">Create a project</h2>
        <form onSubmit={(event) => void onCreate(event)} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm font-medium text-ink" htmlFor="project-name">
            Project name
            <input
              id="project-name"
              className={FIELD}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={80}
              required
              disabled={repository === null || creating}
              placeholder="e.g. Customer analysis"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium text-ink" htmlFor="project-description">
            Description <span className="font-normal text-ink-muted">(optional)</span>
            <textarea
              id="project-description"
              className="min-h-20 rounded-md border border-control-border bg-surface px-3 py-2 text-sm text-ink"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={500}
              disabled={repository === null || creating}
              placeholder="What is this project for?"
            />
          </label>
          {formError !== null && <p role="alert" className="text-sm text-danger">{formError}</p>}
          <div>
            <button className={BTN_PRIMARY} type="submit" disabled={repository === null || creating || name.trim().length === 0}>
              {creating ? 'Creating…' : 'Create project'}
            </button>
          </div>
        </form>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="project-list-heading">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="project-list-heading" className="text-lg font-semibold text-ink">Your projects</h2>
          <label className="flex items-center gap-2 text-sm text-ink-muted">
            <input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />
            Show archived
          </label>
        </div>
        {error !== null && <p role="alert" className="rounded-md border border-danger-border bg-danger-bg p-3 text-sm text-danger">{error}</p>}
        {loading ? (
          <p role="status" className="text-sm text-ink-muted">Loading projects…</p>
        ) : visibleProjects.length === 0 ? (
          <div className={CARD}>
            <p className="font-medium text-ink">{showArchived ? 'No projects found.' : 'No projects yet.'}</p>
            <p className="mt-1 text-sm text-ink-muted">Create a project to keep related datasets and work together.</p>
          </div>
        ) : (
          <ul className="flex flex-col gap-3">
            {visibleProjects.map((project) => (
              <li key={project.id} className={CARD}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    {editingProjectId === project.id ? (
                      <form onSubmit={(event) => void renameProject(event, project.id)} className="flex flex-wrap items-center gap-2">
                        <label className="sr-only" htmlFor={`rename-${project.id}`}>New project name</label>
                        <input id={`rename-${project.id}`} className={FIELD} value={editingName} onChange={(event) => setEditingName(event.target.value)} maxLength={80} required autoFocus />
                        <button type="submit" className={BTN_PRIMARY}>Save name</button>
                        <button type="button" className={BTN_SECONDARY} onClick={() => setEditingProjectId(null)}>Cancel</button>
                      </form>
                    ) : (
                      <Link to={`/projects/${project.id}`} className={`rounded-sm text-base font-semibold text-ink underline underline-offset-2 ${FOCUS_RING}`}>
                        {project.name}
                      </Link>
                    )}
                    {project.archivedAt !== null && <span className="ml-2 rounded bg-surface px-2 py-0.5 text-xs text-ink-muted">Archived</span>}
                    <p className="mt-1 text-sm text-ink-muted">{project.description || 'No description'}</p>
                    <p className="mt-2 text-xs text-ink-muted">{project.datasetIds.length} datasets · Updated {new Date(project.updatedAt).toLocaleDateString()}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={BTN_SECONDARY} onClick={() => { setEditingProjectId(project.id); setEditingName(project.name) }}>Rename</button>
                    {project.archivedAt === null ? (
                      <button type="button" className={BTN_SECONDARY} onClick={() => void archiveProject(project.id)}>Archive</button>
                    ) : (
                      <button type="button" className={BTN_SECONDARY} onClick={() => void restoreProject(project.id)}>Restore</button>
                    )}
                    <button type="button" className={BTN_DANGER} onClick={() => void deleteProject(project.id, project.name)}>Delete</button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  )
}
