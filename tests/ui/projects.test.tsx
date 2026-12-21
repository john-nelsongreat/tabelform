// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import type { ProjectRepository } from '../../src/core/projects/repository'
import { ProjectsPage } from '../../src/ui/ProjectsPage'
import { ProjectStoreProvider } from '../../src/ui/projects/ProjectStoreProvider'

function makeRepository(): ProjectRepository {
  const projects: Array<{
    schemaVersion: 1
    id: string
    name: string
    description: string
    createdAt: string
    updatedAt: string
    archivedAt: string | null
    datasetIds: string[]
    sourceFileIds: string[]
  }> = []
  return {
    createProject: vi.fn(async ({ name, description = '' }) => {
      const now = '2026-12-10T12:00:00.000Z'
      const project = {
        schemaVersion: 1 as const,
        id: 'project-1',
        name: name.trim(),
        description,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        datasetIds: [],
        sourceFileIds: [],
      }
      projects.push(project)
      return project
    }),
    listProjects: vi.fn(async () => projects),
    getProject: vi.fn(async (id: string) => projects.find((project) => project.id === id) ?? null),
    updateProject: vi.fn(async (id: string, patch: { name?: string; description?: string }) => {
      const project = projects.find((item) => item.id === id)
      if (project === undefined) throw new Error('not found')
      if (patch.name !== undefined) project.name = patch.name.trim()
      if (patch.description !== undefined) project.description = patch.description
      return project
    }),
    archiveProject: vi.fn(async (id: string) => {
      const project = projects.find((item) => item.id === id)
      if (project === undefined) throw new Error('not found')
      project.archivedAt = '2026-12-10T13:00:00.000Z'
      return project
    }),
    restoreProject: vi.fn(async (id: string) => {
      const project = projects.find((item) => item.id === id)
      if (project === undefined) throw new Error('not found')
      project.archivedAt = null
      return project
    }),
    createProjectBackup: vi.fn(async () => new Blob([])),
    restoreProjectBackup: vi.fn(async () => { throw new Error('not used') }),
    deleteProject: vi.fn(async (id: string) => {
      const index = projects.findIndex((project) => project.id === id)
      if (index < 0) return false
      projects.splice(index, 1)
      return true
    }),
    createSourceFile: vi.fn(async () => { throw new Error('not used') }),
    addImportedDataset: vi.fn(async () => { throw new Error('not used') }),
    addBatchProcessedDatasets: vi.fn(async () => { throw new Error('not used') }),
    createDataset: vi.fn(async () => { throw new Error('not used') }),
    listDatasets: vi.fn(async () => []),
    getSourceFile: vi.fn(async () => null),
    listDatasetVersions: vi.fn(async () => []),
    getDatasetVersion: vi.fn(async () => null),
    createDatasetVersion: vi.fn(async () => { throw new Error('not used') }),
    restoreDatasetVersion: vi.fn(async () => { throw new Error('not used') }),
    branchDatasetVersion: vi.fn(async () => { throw new Error('not used') }),
    removeDatasetReference: vi.fn(async () => false),
    addActivity: vi.fn(async () => { throw new Error('not used') }),
    listProjectRecipes: vi.fn(async () => []),
    getProjectRecipe: vi.fn(async () => null),
    saveProjectRecipe: vi.fn(async () => { throw new Error('not used') }),
    renameProjectRecipe: vi.fn(async () => { throw new Error('not used') }),
    removeProjectRecipe: vi.fn(async () => false),
    listActivity: vi.fn(async () => []),
  }
}

describe('projects page', () => {
  it('creates a project and displays it in the project list', async () => {
    const repository = makeRepository()
    render(
      <MemoryRouter initialEntries={['/projects']}>
        <ProjectStoreProvider repository={repository}>
          <Routes>
            <Route path="/projects" element={<ProjectsPage />} />
            <Route path="/projects/:projectId" element={<p>Project overview route</p>} />
          </Routes>
        </ProjectStoreProvider>
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'Customer review' } })
    fireEvent.change(screen.getByLabelText(/Description/), { target: { value: 'Quarterly work' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }))

    await waitFor(() => expect(repository.createProject).toHaveBeenCalledWith({
      name: 'Customer review',
      description: 'Quarterly work',
    }))
    expect(await screen.findByText('Project overview route')).toBeInTheDocument()
  })

  it('renames a project without changing its identity', async () => {
    const repository = makeRepository()
    await repository.createProject({ name: 'Original name' })
    render(
      <MemoryRouter initialEntries={['/projects']}>
        <ProjectStoreProvider repository={repository}>
          <ProjectsPage />
        </ProjectStoreProvider>
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Rename' }))
    fireEvent.change(screen.getByLabelText('New project name'), { target: { value: 'Updated name' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }))
    expect(await screen.findByText('Updated name')).toBeInTheDocument()
    expect(repository.updateProject).toHaveBeenCalledWith('project-1', { name: 'Updated name' })
  })

  it('restores an archived project to the active list', async () => {
    const repository = makeRepository()
    await repository.createProject({ name: 'Archived workspace' })
    await repository.archiveProject('project-1')
    render(
      <MemoryRouter initialEntries={['/projects']}>
        <ProjectStoreProvider repository={repository}>
          <ProjectsPage />
        </ProjectStoreProvider>
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByLabelText('Show archived'))
    expect(await screen.findByRole('link', { name: 'Archived workspace' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }))
    await waitFor(() => expect(repository.restoreProject).toHaveBeenCalledWith('project-1'))
    fireEvent.click(screen.getByLabelText('Show archived'))
    expect(await screen.findByRole('link', { name: 'Archived workspace' })).toBeInTheDocument()
    expect(repository.listProjects).toHaveBeenLastCalledWith({ includeArchived: true })
  })

  it('shows an honest empty state when no projects exist', async () => {
    const repository = makeRepository()
    render(
      <MemoryRouter initialEntries={['/projects']}>
        <ProjectStoreProvider repository={repository}>
          <ProjectsPage />
        </ProjectStoreProvider>
      </MemoryRouter>,
    )
    expect(await screen.findByText('No projects yet.')).toBeInTheDocument()
  })
})
