import { describe, expect, it } from 'vitest'

import {
  mapProjectStorageError,
  ProjectRepositoryError,
} from '../../../src/core/projects/repository'

describe('project storage error mapping', () => {
  it('maps quota exhaustion to an actionable recovery error', () => {
    const error = mapProjectStorageError(new DOMException('Quota exceeded', 'QuotaExceededError'))
    expect(error).toBeInstanceOf(ProjectRepositoryError)
    expect(error.code).toBe('quota-exceeded')
    expect(error.message).toContain('Browser storage is full')
    expect(error.message).toContain('Removing a dataset reference does not delete its original file')
    expect(error.message).toContain('permanently delete an unused project')
    expect(error.message).toContain('Export anything you need first')
  })

  it('maps denied or invalid browser storage to storage-unavailable', () => {
    const denied = mapProjectStorageError(new DOMException('Denied', 'SecurityError'))
    const invalid = mapProjectStorageError(new DOMException('Closed', 'InvalidStateError'))
    expect(denied.code).toBe('storage-unavailable')
    expect(invalid.code).toBe('storage-unavailable')
  })

  it('maps cross-realm DOMException-shaped storage errors by name', () => {
    const quota = mapProjectStorageError({ name: 'QuotaExceededError', message: 'Quota exceeded' })
    const version = mapProjectStorageError({ name: 'VersionError', message: 'Database version is newer' })
    expect(quota.code).toBe('quota-exceeded')
    expect(version.code).toBe('storage-unavailable')
    expect(version.message).toContain('newer Tabelform version')
  })

  it('preserves domain errors and wraps unexpected transaction failures', () => {
    const domainError = new ProjectRepositoryError('not-found', 'Missing project')
    expect(mapProjectStorageError(domainError)).toBe(domainError)

    const unexpected = mapProjectStorageError(new Error('unexpected'))
    expect(unexpected.code).toBe('transaction-failed')
    expect(unexpected.message).toContain('No partial change was saved')
  })
})
