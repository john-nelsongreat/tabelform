import { describe, expect, it } from 'vitest'

import { preflightRecipeBatch, runRecipeBatch, type BatchFileSource } from '../../../src/core/recipes/batch'
import { parseRecipe, type Recipe } from '../../../src/core/schemas/recipe'
import type { ApplyOperationsResult } from '../../../src/core/operations/types'
import type { Dataset, ImportResult } from '../../../src/core/types'

const recipeResult = parseRecipe({
  schemaVersion: 1,
  id: 'recipe-batch-001',
  name: 'Trim names',
  importSettings: { delimiter: 'auto', encoding: 'utf-8', headerRecordIndex: 1 },
  operations: [{ type: 'trim', scope: { kind: 'columns', columns: [{ name: 'name', occurrence: 1 }] } }],
  sourceColumns: [{ name: 'id', occurrence: 1 }, { name: 'name', occurrence: 1 }],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
})
if (!recipeResult.ok) throw new Error('Batch recipe fixture is invalid.')
const recipe: Recipe = recipeResult.recipe

function dataset(includeName = true): Dataset {
  return {
    columns: [
      { id: 'id', name: 'id', occurrence: 1, rawHeader: 'id', synthetic: false },
      ...(includeName ? [{ id: 'name', name: 'name', occurrence: 1, rawHeader: 'name', synthetic: false }] : []),
    ],
    rows: [includeName ? ['1', ' Ada '] : ['1']],
  }
}

function imported(fileName: string): ImportResult {
  if (fileName === 'broken.csv') return { ok: false, errors: [{ code: 'parse-error', message: 'Malformed CSV.' }] }
  return {
    ok: true,
    dataset: dataset(fileName !== 'missing-column.csv'),
    warnings: [],
    settingsUsed: { delimiter: ',', encoding: 'utf-8', headerRecordIndex: 1 },
    detected: { delimiter: ',', delimiterSource: 'detected' },
    ignoredRecords: [],
  }
}

function source(fileName: string, id = fileName): BatchFileSource<string> {
  return { id, fileName, source: fileName }
}

function applied(input: Dataset): ApplyOperationsResult {
  return {
    ok: true,
    dataset: input,
    rowSources: [1],
    steps: [],
    cumulative: { rowsRemoved: 0, valuesChanged: 0, columnsAffected: [] },
  }
}

describe('multi-file recipe batch orchestration', () => {
  it('preflights every file before transformations and isolates import and compatibility failures', async () => {
    const files = [source('good.csv'), source('missing-column.csv'), source('broken.csv')]
    const preflight = await preflightRecipeBatch(recipe, files, async file => imported(file.source), {
      onProgress: () => { /* progress is asserted below */ },
    })

    expect(preflight.completed).toBe(3)
    expect(preflight.total).toBe(3)
    expect(preflight.cancelled).toBe(false)
    expect(preflight.entries.map(entry => entry.status)).toEqual(['compatible', 'blocked', 'import-failed'])
    expect(preflight.entries[1]?.errors.join(' ')).toContain('name')
    expect(preflight.entries[2]?.errors.join(' ')).toContain('Malformed CSV')
  })

  it('preserves successful outputs when another compatible file fails during application', async () => {
    const files = [source('good.csv'), source('bad-apply.csv'), source('missing-column.csv'), source('broken.csv')]
    const preflight = await preflightRecipeBatch(recipe, files, async file => imported(file.source))
    const appliedNames: string[] = []
    const run = await runRecipeBatch(
      recipe,
      preflight.entries,
      async file => {
        const result = imported(file.source)
        return result.ok ? { ...result, settingsUsed: { ...result.settingsUsed, delimiter: ';' }, detected: { delimiter: ';', delimiterSource: 'detected' as const } } : result
      },
      async file => {
        appliedNames.push(file.fileName)
        if (file.fileName === 'bad-apply.csv') {
          return { ok: false, errors: [{ stepIndex: 0, code: 'invalid-operation', message: 'Synthetic apply failure.' }] }
        }
        return applied(dataset())
      },
      () => ({ bytes: new TextEncoder().encode('id,name\n1,Ada\n'), rowCount: 1, columnCount: 2 }),
    )

    expect(appliedNames).toEqual(['good.csv', 'bad-apply.csv'])
    expect(run.entries.map(entry => entry.status)).toEqual(['success', 'failed'])
    expect(run.entries[0]?.outputBytes).toBeInstanceOf(Uint8Array)
    expect(run.entries[0]?.rowCount).toBe(1)
    expect(run.entries[0]?.outputDelimiter).toBe(';')
    expect(run.entries[1]?.errors.join(' ')).toContain('Synthetic apply failure')
    expect(run.total).toBe(2)
    expect(run.completed).toBe(2)
  })

  it('cancels between files without discarding the completed file result', async () => {
    const files = [source('one.csv'), source('two.csv'), source('three.csv')]
    let checks = 0
    const preflight = await preflightRecipeBatch(recipe, files, async file => imported(file.source), {
      shouldCancel: () => checks++ >= 1,
    })
    expect(preflight.entries.map(entry => entry.fileName)).toEqual(['one.csv'])
    expect(preflight.completed).toBe(1)
    expect(preflight.cancelled).toBe(true)
  })

  it('cancels processing at file boundaries and retains completed successful output', async () => {
    const files = [source('one.csv'), source('two.csv'), source('three.csv')]
    const preflight = await preflightRecipeBatch(recipe, files, async file => imported(file.source))
    let checks = 0
    const run = await runRecipeBatch(
      recipe,
      preflight.entries,
      async file => imported(file.source),
      async (_file, _selectedRecipe, result) => applied(result.dataset),
      () => ({ bytes: new TextEncoder().encode('ok'), rowCount: 1, columnCount: 2 }),
      { shouldCancel: () => checks++ >= 1 },
    )
    expect(run.entries).toHaveLength(1)
    expect(run.entries[0]?.status).toBe('success')
    expect(run.entries[0]?.outputBytes).toBeInstanceOf(Uint8Array)
    expect(run.cancelled).toBe(true)
    expect(run.completed).toBe(1)
    expect(run.total).toBe(3)
  })

  it('reports per-file progress in deterministic source order', async () => {
    const progress: string[] = []
    const files = [source('first.csv'), source('second.csv')]
    await preflightRecipeBatch(recipe, files, async file => imported(file.source), {
      onProgress: value => progress.push(value.completed + '/' + value.total + ':' + value.fileName),
    })
    expect(progress).toEqual(['1/2:first.csv', '2/2:second.csv'])
  })
})
