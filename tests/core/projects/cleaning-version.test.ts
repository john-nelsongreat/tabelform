import { describe, expect, it } from 'vitest'

import packageJson from '../../../package.json'
import {
  cleaningOperationLog,
  snapshotImportSettings,
  TABELFORM_SOFTWARE_VERSION,
} from '../../../src/core/projects/cleaning-version'
import type { Operation } from '../../../src/core/schemas/operations'

const OPERATIONS: Operation[] = [
  { type: 'trim', scope: { kind: 'all' } },
  {
    type: 'removeDuplicates',
    keys: { kind: 'columns', columns: [{ name: 'id', occurrence: 1 }] },
    keep: 'last',
    caseSensitive: false,
    compareAfterTrim: true,
  },
  {
    type: 'handleMissingValues',
    action: { kind: 'fill', columns: [{ name: 'name', occurrence: 1 }], value: 'Unknown' },
  },
]

describe('dataset-version cleaning provenance', () => {
  it('records operations in order with their own parameters and software/schema versions', () => {
    const log = cleaningOperationLog(OPERATIONS)

    expect(log.map((entry) => entry.type)).toEqual([
      'trim',
      'removeDuplicates',
      'handleMissingValues',
    ])
    expect(log.map((entry) => JSON.parse(entry.parametersJson))).toEqual([
      { scope: { kind: 'all' } },
      {
        keys: { kind: 'columns', columns: [{ name: 'id', occurrence: 1 }] },
        keep: 'last',
        caseSensitive: false,
        compareAfterTrim: true,
      },
      {
        action: {
          kind: 'fill',
          columns: [{ name: 'name', occurrence: 1 }],
          value: 'Unknown',
        },
      },
    ])
    expect(log.every((entry) => entry.schemaVersion === 1)).toBe(true)
    expect(log.every((entry) => entry.softwareVersion === TABELFORM_SOFTWARE_VERSION)).toBe(true)
    expect(TABELFORM_SOFTWARE_VERSION).toBe(packageJson.version)
  })

  it('describes the snapshot file rather than inheriting source-reference settings', () => {
    expect(snapshotImportSettings({
      delimiter: ';',
      encoding: 'windows-1252',
      headerRecordIndex: 4,
    })).toEqual({
      delimiter: ';',
      encoding: 'utf-8',
      headerRecordIndex: 1,
    })
  })
})
