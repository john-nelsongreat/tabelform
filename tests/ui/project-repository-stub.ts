import { vi } from 'vitest'

import type { ProjectRepository } from '../../src/core/projects/repository'

/**
 * A typed repository test double. Methods that a test does not override stay stable spies
 * that fail if called, so "was not called" assertions are never vacuous.
 */
export function createProjectRepositoryStub(
  overrides: Partial<ProjectRepository> = {},
): ProjectRepository {
  const methods: Partial<ProjectRepository> = {
    listProjects: vi.fn(async () => []),
    listProjectRecipes: vi.fn(async () => []),
    listActivity: vi.fn(async () => []),
    ...overrides,
  }
  const fallbacks = new Map<PropertyKey, unknown>()

  return new Proxy(methods as ProjectRepository, {
    get(target, property, receiver) {
      if (Object.hasOwn(target, property)) {
        return Reflect.get(target, property, receiver)
      }
      let fallback = fallbacks.get(property)
      if (fallback === undefined) {
        fallback = vi.fn(async () => {
          throw new Error(`Unexpected project repository call: ${String(property)}`)
        })
        fallbacks.set(property, fallback)
      }
      return fallback
    },
  })
}
