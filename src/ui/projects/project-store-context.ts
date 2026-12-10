import { createContext, useContext } from 'react'

import type { ProjectRepository } from '../../core/projects/repository'
import type { Project } from '../../core/projects/model'

export interface ProjectStoreValue {
  repository: ProjectRepository | null
  projects: Project[]
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
}

export const ProjectStoreContext = createContext<ProjectStoreValue | null>(null)

export function useOptionalProjectStore(): ProjectStoreValue | null {
  return useContext(ProjectStoreContext)
}

export function useProjectStore(): ProjectStoreValue {
  const value = useOptionalProjectStore()
  if (value === null) {
    throw new Error('useProjectStore must be used inside a ProjectStoreProvider')
  }
  return value
}
