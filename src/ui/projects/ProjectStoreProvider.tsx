import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'

import type { Project } from '../../core/projects/model'
import {
  createProjectRepository,
  type ProjectRepository,
} from '../../core/projects/repository'
import { ProjectStoreContext, type ProjectStoreValue } from './project-store-context'

interface ProjectStoreProviderProps {
  repository?: ProjectRepository
  children: ReactNode
}

interface RepositoryState {
  repository: ProjectRepository | null
  initialError: string | null
}

function createRepositoryState(repository: ProjectRepository | undefined): RepositoryState {
  if (repository !== undefined) return { repository, initialError: null }
  try {
    return { repository: createProjectRepository(), initialError: null }
  } catch (error) {
    return {
      repository: null,
      initialError: error instanceof Error ? error.message : 'Project storage is unavailable.',
    }
  }
}

export function ProjectStoreProvider({ repository: injectedRepository, children }: ProjectStoreProviderProps) {
  const [repositoryState] = useState(() => createRepositoryState(injectedRepository))
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(repositoryState.repository !== null)
  const [error, setError] = useState<string | null>(repositoryState.initialError)

  const refresh = useCallback(async () => {
    if (repositoryState.repository === null) return
    setLoading(true)
    try {
      setProjects(await repositoryState.repository.listProjects({ includeArchived: true }))
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Projects could not be loaded.')
    } finally {
      setLoading(false)
    }
  }, [repositoryState.repository])

  useEffect(() => {
    const currentRepository = repositoryState.repository
    if (currentRepository === null) return
    let active = true
    void currentRepository.listProjects({ includeArchived: true })
      .then((records) => {
        if (!active) return
        setProjects(records)
        setError(null)
      })
      .catch((cause: unknown) => {
        if (!active) return
        setError(cause instanceof Error ? cause.message : 'Projects could not be loaded.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [repositoryState.repository])

  const value = useMemo<ProjectStoreValue>(
    () => ({
      repository: repositoryState.repository,
      projects,
      loading,
      error,
      refresh,
    }),
    [repositoryState.repository, projects, loading, error, refresh],
  )

  return <ProjectStoreContext.Provider value={value}>{children}</ProjectStoreContext.Provider>
}
