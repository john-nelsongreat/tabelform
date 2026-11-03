// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { exportFileName } from '../../../src/core/export/filename'

describe('exportFileName', () => {
  it('replaces the extension with -cleaned.csv', () => {
    expect(exportFileName('customers.csv')).toBe('customers-cleaned.csv')
    expect(exportFileName('report.txt')).toBe('report-cleaned.csv')
  })

  it('keeps dots before the final extension', () => {
    expect(exportFileName('archive.tar.gz')).toBe('archive.tar-cleaned.csv')
    expect(exportFileName('my.report.final.csv')).toBe('my.report.final-cleaned.csv')
  })

  it('adds the suffix when there is no extension', () => {
    expect(exportFileName('notes')).toBe('notes-cleaned.csv')
  })

  it('replaces Windows-invalid characters and control characters with hyphens', () => {
    expect(exportFileName('a\\b/c:d*e?f"g<h>i|j.csv')).toBe('a-b-c-d-e-f-g-h-i-j-cleaned.csv')
    expect(exportFileName('a\u0001b\u001fc.csv')).toBe('a-b-c-cleaned.csv')
  })

  it('never returns a path separator', () => {
    for (const name of ['../secret.csv', '..\\secret.csv', 'C:\\data\\file.csv']) {
      const result = exportFileName(name)
      expect(result).not.toContain('/')
      expect(result).not.toContain('\\')
    }
  })

  it('falls back when nothing usable remains', () => {
    expect(exportFileName('')).toBe('cleaned.csv')
    expect(exportFileName('.csv')).toBe('cleaned.csv')
    expect(exportFileName('   ')).toBe('cleaned.csv')
    expect(exportFileName('.gitignore')).toBe('cleaned.csv')
  })

  it('keeps Unicode names', () => {
    expect(exportFileName('客户名单.csv')).toBe('客户名单-cleaned.csv')
  })

  it('does not truncate a very long name', () => {
    const stem = 'a'.repeat(300)

    expect(exportFileName(`${stem}.csv`)).toBe(`${stem}-cleaned.csv`)
  })

  it('removes only the final extension', () => {
    expect(exportFileName('data.csv.backup.csv')).toBe('data.csv.backup-cleaned.csv')
  })
})
