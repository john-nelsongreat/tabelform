import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'

import type { Project, ProjectActivity, ProjectDataset, ProjectDatasetVersion, ProjectRecipe } from '../core/projects/model'
import { parseProjectBackup } from '../core/projects/backup'
import { sha256Blob } from '../core/projects/hash'
import { createProjectExcelPersistence } from '../core/projects/excel-workbook-store'
import type { ProjectExcelWorkbook } from '../core/projects/excel-workbook'
import { BTN_DANGER, BTN_SECONDARY, CARD, LINK } from './styles'
import { useProjectStore } from './projects/project-store-context'
import { useImportSession } from './import-session-context'
import { downloadBlob } from './download'

export function ProjectOverviewPage() {
  const { projectId } = useParams<{ projectId: string }>()
  const { repository, refresh } = useProjectStore()
  const excelPersistence = useMemo(() => createProjectExcelPersistence(), [])
  const navigate = useNavigate()
  const { bytes: activeBytes, openFile } = useImportSession()
  const [project, setProject] = useState<Project | null>(null)
  const [datasets, setDatasets] = useState<ProjectDataset[]>([])
  const [activity, setActivity] = useState<ProjectActivity[]>([])
  const [projectRecipes, setProjectRecipes] = useState<ProjectRecipe[]>([])
  const [excelWorkbooks, setExcelWorkbooks] = useState<ProjectExcelWorkbook[]>([])
  const [versionsByDataset, setVersionsByDataset] = useState<Record<string, ProjectDatasetVersion[]>>({})
  const [openingDatasetId, setOpeningDatasetId] = useState<string | null>(null)
  const [restoringVersionId, setRestoringVersionId] = useState<string | null>(null)
  const [backupBusy, setBackupBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [removingDatasetId, setRemovingDatasetId] = useState<string | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const focusedProjectRef = useRef<string | null>(null)

  useEffect(() => {
    if (loading || project === null || focusedProjectRef.current === project.id) return
    focusedProjectRef.current = project.id
    headingRef.current?.focus()
  }, [loading, project])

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
        const [nextProject, nextDatasets, nextActivity, nextRecipes, nextExcelWorkbooks] = await Promise.all([
          repository.getProject(projectId),
          repository.listDatasets(projectId),
          repository.listActivity(projectId, 20),
          repository.listProjectRecipes(projectId),
          typeof indexedDB === 'undefined' ? Promise.resolve([]) : excelPersistence.list(projectId),
        ])
        const versionEntries = await Promise.all(nextDatasets.map(async (dataset) => (
          [dataset.id, await repository.listDatasetVersions(projectId, dataset.id)] as const
        )))
        if (!active) return
        setProject(nextProject)
        setDatasets(nextDatasets)
        setActivity(nextActivity)
        setProjectRecipes(nextRecipes)
        setExcelWorkbooks(nextExcelWorkbooks)
        setVersionsByDataset(Object.fromEntries(versionEntries))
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
  }, [excelPersistence, repository, projectId])

  async function removeProjectRecipe(recipeId: string, recipeName: string): Promise<void> {
    if (repository === null || project === null || project.archivedAt !== null) return
    if (!window.confirm(`Delete the project recipe “${recipeName}”? This cannot be undone.`)) return
    setError(null)
    try {
      await repository.removeProjectRecipe(project.id, recipeId)
      setProjectRecipes((current) => current.filter((record) => record.id !== recipeId))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The project recipe could not be deleted.')
    }
  }

  async function exportBackup() {
    if (repository === null || project === null) return
    setBackupBusy(true)
    setError(null)
    try {
      const backup = await repository.createProjectBackup(project.id)
      const safeName = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project'
      downloadBlob(backup, `${safeName}.tfbackup`, 'application/vnd.tabelform.project-backup')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The project backup could not be created.')
    } finally {
      setBackupBusy(false)
    }
  }

  async function restoreBackup(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (file === undefined || repository === null) return
    setBackupBusy(true)
    setError(null)
    try {
      const backup = await parseProjectBackup(file)
      if (!window.confirm(
        `Restore “${backup.project.name}” as a separate project? Existing projects will not be overwritten.`,
      )) return
      const restored = await repository.restoreProjectBackup(backup)
      await refresh()
      navigate(`/projects/${restored.id}`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The selected project backup could not be restored.')
    } finally {
      setBackupBusy(false)
    }
  }

  async function openDatasetVersion(dataset: ProjectDataset, version: ProjectDatasetVersion) {
    if (repository === null || project === null) return
    if (version.engine !== 'csv') {
      setError('This Excel version is preserved, but the Excel workspace is not available yet.')
      return
    }
    if (activeBytes !== null && !window.confirm(
      'Opening this saved dataset will replace the current import and cleaning workspace. Continue?',
    )) return
    setOpeningDatasetId(dataset.id)
    setError(null)
    try {
      let payload: Blob
      let fileName = dataset.name
      if (version.storageKind === 'snapshot') {
        if (version.payload === null) {
          throw new Error('This saved dataset snapshot is missing its binary payload.')
        }
        if (await sha256Blob(version.payload) !== version.contentHash) {
          throw new Error('This saved dataset snapshot failed its integrity check. It was not opened.')
        }
        payload = version.payload
        // A snapshot is self-contained; do not make recovery depend on the original source file.
        fileName = dataset.name
      } else {
        if (version.sourceFileId === null) {
          throw new Error('This dataset version has no original source file to reopen.')
        }
        const source = await repository.getSourceFile(project.id, version.sourceFileId)
        if (source === null) {
          throw new Error('The original source file for this dataset version is missing.')
        }
        if (source.contentHash !== undefined && source.contentHash !== version.contentHash) {
          throw new Error('The saved dataset version does not match its original source file.')
        }
        payload = source.bytes
        fileName = source.fileName
      }
      const bytes = new Uint8Array(await payload.arrayBuffer())
      openFile(fileName, bytes, version.importSettings ?? undefined)
      navigate(`/import?projectId=${encodeURIComponent(project.id)}&reopenedDataset=${encodeURIComponent(dataset.id)}&versionId=${encodeURIComponent(version.id)}&legacySettings=${version.importSettings === null ? '1' : '0'}`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The saved dataset could not be reopened.')
    } finally {
      setOpeningDatasetId(null)
    }
  }

  async function restoreVersion(dataset: ProjectDataset, version: ProjectDatasetVersion) {
    if (repository === null || project === null) return
    if (!window.confirm(
      `Restore version ${version.version} as a new version? Newer versions will remain available.`,
    )) return
    setRestoringVersionId(version.id)
    setError(null)
    try {
      const restored = await repository.restoreDatasetVersion(project.id, dataset.id, version.id)
      const [nextDatasets, nextVersions, nextActivity] = await Promise.all([
        repository.listDatasets(project.id),
        repository.listDatasetVersions(project.id, dataset.id),
        repository.listActivity(project.id, 20),
      ])
      setDatasets(nextDatasets)
      setVersionsByDataset((current) => ({ ...current, [dataset.id]: nextVersions }))
      setActivity(nextActivity)
      setError(null)
      await refresh()
      if (restored.version !== dataset.version + 1) {
        setError('The restored version was saved, but its version number needs review.')
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The dataset version could not be restored.')
    } finally {
      setRestoringVersionId(null)
    }
  }

  async function branchVersion(dataset: ProjectDataset, version: ProjectDatasetVersion) {
    if (repository === null || project === null) return
    const suggested = `${dataset.name} (branch)`
    const name = window.prompt('Name the new dataset branch', suggested)?.trim()
    if (name === undefined || name.length === 0) return
    try {
      await repository.branchDatasetVersion(project.id, dataset.id, version.id, name)
      const nextDatasets = await repository.listDatasets(project.id)
      const versionEntries = await Promise.all(nextDatasets.map(async (item) => (
        [item.id, await repository.listDatasetVersions(project.id, item.id)] as const
      )))
      setDatasets(nextDatasets)
      setVersionsByDataset(Object.fromEntries(versionEntries))
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The dataset branch could not be created.')
    }
  }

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
        const [nextDatasets, nextActivity, nextProject, nextExcelWorkbooks] = await Promise.all([
          repository.listDatasets(project.id),
          repository.listActivity(project.id, 20),
          repository.getProject(project.id),
          typeof indexedDB === 'undefined' ? Promise.resolve([]) : excelPersistence.list(project.id),
        ])
        setDatasets(nextDatasets)
        setActivity(nextActivity)
        setProject(nextProject)
        setExcelWorkbooks(nextExcelWorkbooks)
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
        {project !== null && (
          <div className="flex flex-wrap items-center gap-2">
            {project.archivedAt === null && (
              <Link to={`/clean?projectId=${encodeURIComponent(project.id)}`} className={BTN_SECONDARY}>
                Import file to project
              </Link>
            )}
            <button type="button" className={BTN_SECONDARY} disabled={backupBusy} onClick={() => void exportBackup()}>
              {backupBusy ? 'Preparing backup…' : 'Export project backup'}
            </button>
            <label className={BTN_SECONDARY}>
              Restore backup
              <input
                type="file"
                className="sr-only"
                accept=".tfbackup,application/vnd.tabelform.project-backup"
                disabled={backupBusy}
                onChange={(event) => void restoreBackup(event)}
              />
            </label>
          </div>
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
              <h1 ref={headingRef} tabIndex={-1} className="text-3xl font-semibold tracking-tight text-ink">{project.name}</h1>
              <p className="text-sm text-ink-muted">{project.description || 'No project description.'}</p>
              {project.archivedAt !== null && <p className="text-sm font-medium text-warning">This project is archived.</p>}
            </div>
            {project.archivedAt === null ? (
              <button type="button" className={BTN_SECONDARY} onClick={() => void archive()}>Archive project</button>
            ) : (
              <button type="button" className={BTN_SECONDARY} onClick={() => void restore()}>Restore project</button>
            )}
          </header>

          <section className="flex flex-col gap-3" aria-labelledby="excel-workbooks-heading">
            <div className="flex items-center justify-between gap-3">
              <h2 id="excel-workbooks-heading" className="text-lg font-semibold text-ink">Excel workbooks</h2>
              <span className="text-sm text-ink-muted">{excelWorkbooks.length} saved</span>
            </div>
            {excelWorkbooks.length === 0 ? (
              <div className={CARD}>
                <p className="text-sm text-ink-muted">No Excel workbooks have been saved to this project.</p>
                {project.archivedAt === null && (
                  <p className="mt-2 text-sm"><Link to={`/clean?projectId=${encodeURIComponent(project.id)}`} className={LINK}>Open Cleaning to import a file</Link></p>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {excelWorkbooks.map((workbook) => (
                  <article key={workbook.id} className={CARD}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="break-words font-medium text-ink">{workbook.workbook.fileName}</h3>
                        <p className="text-sm text-ink-muted">
                          {workbook.selectedWorksheetIds.length} selected worksheet(s) · {workbook.worksheets.length} total
                        </p>
                        <p className="text-xs text-ink-muted">
                          {workbook.worksheetHeaderRows.map((item) => {
                            const sheet = workbook.worksheets.find((candidate) => candidate.id === item.worksheetId)
                            return `${sheet?.name ?? item.worksheetId}: header row ${item.headerRowIndex}`
                          }).join(' · ')}
                        </p>
                      </div>
                      <Link
                        to={`/excel?projectId=${encodeURIComponent(project.id)}&workbookId=${encodeURIComponent(workbook.id)}`}
                        className={BTN_SECONDARY}
                      >
                        Reopen workbook
                      </Link>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="flex flex-col gap-3" aria-labelledby="datasets-heading">
            <div className="flex items-center justify-between gap-3">
              <h2 id="datasets-heading" className="text-lg font-semibold text-ink">Datasets</h2>
              <span className="text-sm text-ink-muted">{datasets.length} saved</span>
            </div>
            {datasets.length === 0 ? (
              <div className={CARD}>
                <p className="font-medium text-ink">No datasets in this project yet.</p>
                <p className="mt-1 text-sm text-ink-muted">Open Cleaning and use Import to add a CSV or Excel dataset to this project.</p>
              </div>
            ) : (
              <ul className="flex flex-col gap-2">
                {datasets.map((dataset) => (
                  <li key={dataset.id} id={`dataset-${dataset.id}`} className={CARD}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium text-ink">{dataset.name}</p>
                        <p className="text-xs text-ink-muted">Version {dataset.version} · Added {new Date(dataset.createdAt).toLocaleDateString()}</p>
                        <p className="text-xs text-ink-muted">{(versionsByDataset[dataset.id] ?? []).length} version record(s) · original file retained</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          className={BTN_SECONDARY}
                          disabled={openingDatasetId !== null || project.archivedAt !== null || (versionsByDataset[dataset.id] ?? []).length === 0}
                          onClick={() => {
                            const versions = versionsByDataset[dataset.id] ?? []
                            const current = versions.find((version) => version.id === dataset.currentVersionId) ?? versions[0]
                            if (current !== undefined) void openDatasetVersion(dataset, current)
                          }}
                        >
                          {openingDatasetId === dataset.id ? 'Opening…' : 'Open saved dataset'}
                        </button>
                        <button
                          type="button"
                          className={BTN_DANGER}
                          disabled={removingDatasetId !== null || project.archivedAt !== null}
                          aria-label={`Remove from project: ${dataset.name}`}
                          onClick={() => void removeDataset(dataset)}
                        >
                          {removingDatasetId === dataset.id ? 'Removing…' : 'Remove from project'}
                        </button>
                      </div>
                      <details className="mt-3 w-full">
                        <summary className="cursor-pointer text-sm font-medium text-ink">Version history</summary>
                        {(versionsByDataset[dataset.id] ?? []).length === 0 ? (
                          <p className="mt-2 text-sm text-ink-muted">No version records are available for this dataset.</p>
                        ) : (
                          <ol className="mt-2 flex flex-col gap-2">
                            {(versionsByDataset[dataset.id] ?? []).map((version) => (
                              <li key={version.id} className="rounded-md border border-subtle p-3 text-sm">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div>
                                    <p className="font-medium text-ink">Version {version.version}{version.id === dataset.currentVersionId ? ' · Current' : ''}</p>
                                    <p className="text-xs text-ink-muted">
                                      {version.engine.toUpperCase()} · {version.rowCount === null ? 'Legacy row count unknown' : `${version.rowCount.toLocaleString()} rows`} · {version.columnCount === null ? 'column count unknown' : `${version.columnCount} columns`}
                                    </p>
                                    <p className="text-xs text-ink-muted">
                                      {version.importSettings === null ? 'Original import settings were not recorded' : `Delimiter: ${version.importSettings.delimiter === '\t' ? 'tab' : version.importSettings.delimiter === ',' ? 'comma' : version.importSettings.delimiter}, encoding: ${version.importSettings.encoding}, header row: ${version.importSettings.headerRecordIndex}`}
                                    </p>
                                    <p className="text-xs text-ink-muted">
                                      Source file reference: {version.sourceFileId ?? 'Not recorded'}
                                    </p>
                                    <p className="text-xs text-ink-muted">
                                      Parent version: {version.parentVersionId ?? 'Original source import'}
                                    </p>
                                    <p className="text-xs text-ink-muted">
                                      Source file: {dataset.name}
                                    </p>
                                    {dataset.parentDatasetId !== null && (
                                      <p className="text-xs text-ink-muted">
                                        Branch of: {datasets.find((item) => item.id === dataset.parentDatasetId)?.name ?? dataset.parentDatasetId}
                                      </p>
                                    )}
                                    {version.restoredFromVersionId !== null && (
                                      <p className="text-xs text-ink-muted">Restored from version: {version.restoredFromVersionId}</p>
                                    )}
                                    {version.operationLog.length > 0 && (
                                      <details className="mt-2">
                                        <summary className="cursor-pointer text-xs font-medium text-ink">
                                          Provenance ({version.operationLog.length} operation{version.operationLog.length === 1 ? '' : 's'})
                                        </summary>
                                        <ol className="mt-2 flex flex-col gap-2">
                                          {version.operationLog.map((operation, index) => (
                                            <li key={`${version.id}-operation-${index}`} className="rounded-md bg-surface-muted p-2 text-xs">
                                              <p className="font-medium text-ink">{operation.type}</p>
                                              <p className="text-ink-muted">Software {operation.softwareVersion} · schema {operation.schemaVersion}</p>
                                              <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words text-ink-muted">{operation.parametersJson}</pre>
                                            </li>
                                          ))}
                                        </ol>
                                      </details>
                                    )}
                                    {version.id !== dataset.currentVersionId && (
                                      <details className="mt-2">
                                        <summary className="cursor-pointer text-xs font-medium text-ink">Compare metadata with current</summary>
                                        <div className="mt-2 space-y-1 text-xs text-ink-muted">
                                          <p>Content: {version.contentHash === (versionsByDataset[dataset.id] ?? []).find((item) => item.id === dataset.currentVersionId)?.contentHash ? 'Identical' : 'Different'}</p>
                                          <p>Rows: {version.rowCount === null ? 'Unknown' : version.rowCount.toLocaleString()} → {(versionsByDataset[dataset.id] ?? []).find((item) => item.id === dataset.currentVersionId)?.rowCount ?? 'Unknown'}</p>
                                          <p>Columns: {version.columnCount ?? 'Unknown'} → {(versionsByDataset[dataset.id] ?? []).find((item) => item.id === dataset.currentVersionId)?.columnCount ?? 'Unknown'}</p>
                                          <p>Recorded operations: {version.operationLog.length} → {(versionsByDataset[dataset.id] ?? []).find((item) => item.id === dataset.currentVersionId)?.operationLog.length ?? 0}</p>
                                          <p>This is a metadata comparison, not a cell-by-cell diff.</p>
                                        </div>
                                      </details>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap gap-2">
                                    <button type="button" className={BTN_SECONDARY} disabled={openingDatasetId !== null} onClick={() => void openDatasetVersion(dataset, version)}>Open</button>
                                    <button type="button" className={BTN_SECONDARY} disabled={restoringVersionId !== null || version.id === dataset.currentVersionId || project.archivedAt !== null} onClick={() => void restoreVersion(dataset, version)}>
                                      {restoringVersionId === version.id ? 'Restoring…' : 'Restore as new version'}
                                    </button>
                                    <button type="button" className={BTN_SECONDARY} disabled={project.archivedAt !== null} onClick={() => void branchVersion(dataset, version)}>Create branch</button>
                                  </div>
                                </div>
                              </li>
                            ))}
                          </ol>
                        )}
                      </details>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="flex flex-col gap-3" aria-labelledby="project-recipes-heading">
            <h2 id="project-recipes-heading" className="text-lg font-semibold text-ink">Project recipes</h2>
            {projectRecipes.length === 0 ? (
              <div className={CARD}>
                <p className="text-sm text-ink-muted">No recipes saved to this project yet. Open a project dataset, add cleaning steps and save them as a project recipe.</p>
              </div>
            ) : (
              <ul className="flex flex-col gap-2">
                {projectRecipes.map((record) => (
                  <li key={record.id} className={CARD}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="font-semibold text-ink">{record.recipe.name}</h3>
                        <p className="mt-1 text-sm text-ink-muted">{record.recipe.operations.length} cleaning steps · Updated {new Date(record.recipe.updatedAt).toLocaleDateString()}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {project.archivedAt === null ? (
                          <Link to={`/replay/${encodeURIComponent(record.id)}?projectId=${encodeURIComponent(project.id)}`} className={LINK}>Replay recipe</Link>
                        ) : (
                          <span className="text-sm text-ink-muted">Archived project</span>
                        )}
                        <button type="button" disabled={project.archivedAt !== null} onClick={() => void removeProjectRecipe(record.id, record.recipe.name)} className={BTN_DANGER}>Delete</button>
                      </div>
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
