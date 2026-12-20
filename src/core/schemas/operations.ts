import { z } from 'zod'

/** Version of the operation payload schema recorded in dataset-version provenance. */
export const OPERATION_SCHEMA_VERSION = 1 as const

/**
 * Recipes and operations reference a column by its trimmed header text plus the 1-based
 * occurrence among columns that share that text. An empty name and every synthetic column
 * are deliberately not expressible: they cannot be selected by name (BEHAVIOR section 10).
 */
export const columnRefSchema = z.object({
  name: z.string().min(1, 'A column name is required.'),
  occurrence: z.number().int().min(1, 'The occurrence must be a whole number of 1 or more.'),
})

const columnListSchema = z
  .array(columnRefSchema)
  .min(1, 'Choose at least one column.')
  .superRefine((columns, context) => {
    const seen = new Set<string>()
    for (const [index, column] of columns.entries()) {
      const key = `${column.name}\u0000${column.occurrence}`
      if (seen.has(key)) {
        context.addIssue({
          code: 'custom',
          path: [index],
          message: 'Each column can appear only once in a scope.',
        })
      }
      seen.add(key)
    }
  })

const columnsScopeSchema = z.object({
  kind: z.literal('columns'),
  columns: columnListSchema,
})

export const trimScopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('all') }),
  columnsScopeSchema,
])

export const trimOperationSchema = z.object({
  type: z.literal('trim'),
  scope: trimScopeSchema,
})

export const removeEmptyRowsOperationSchema = z.object({
  type: z.literal('removeEmptyRows'),
})

const duplicatesKeysSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('all') }),
  z.object({ kind: z.literal('columns'), columns: columnListSchema }),
])

export const removeDuplicatesOperationSchema = z.object({
  type: z.literal('removeDuplicates'),
  keys: duplicatesKeysSchema,
  keep: z.enum(['first', 'last']),
  caseSensitive: z.boolean(),
  compareAfterTrim: z.boolean(),
})

const missingValuesActionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('dropRows'),
    columns: columnListSchema,
    match: z.enum(['any', 'all']),
  }),
  z.object({
    kind: z.literal('fill'),
    columns: columnListSchema,
    value: z
      .string()
      .min(1, 'A fill value is required.')
      .max(1000, 'The fill value must be 1000 characters or fewer.'),
  }),
])

export const handleMissingValuesOperationSchema = z.object({
  type: z.literal('handleMissingValues'),
  action: missingValuesActionSchema,
})

/**
 * The operation union is discriminated on `type`. New operations are added as new members
 * without changing the existing shapes.
 */

const comparisonSchema = z.object({
  kind: z.enum(['equals', 'not-equals', 'contains', 'starts-with', 'ends-with', 'greater-than', 'greater-or-equal', 'less-than', 'less-or-equal', 'is-blank', 'is-not-blank']),
  value: z.string().max(1000).optional(),
  dataType: z.enum(['text', 'number', 'date', 'boolean']).optional(),
  caseSensitive: z.boolean().optional(),
  trimValues: z.boolean().optional(),
}).superRefine((condition, context) => {
  if (!['is-blank', 'is-not-blank'].includes(condition.kind) && condition.value === undefined) {
    context.addIssue({ code: 'custom', path: ['value'], message: 'A comparison value is required for this condition.' })
  }
})
export const filterRowsOperationSchema = z.object({
  type: z.literal('filterRows'),
  conditions: z.array(z.object({ column: columnRefSchema, condition: comparisonSchema })).min(1).max(16),
  match: z.enum(['all', 'any']).optional(),
  keepMatches: z.boolean().default(true),
})
export const sortRowsOperationSchema = z.object({
  type: z.literal('sortRows'),
  keys: z.array(z.object({
    column: columnRefSchema,
    direction: z.enum(['ascending', 'descending']),
    dataType: z.enum(['text', 'number', 'date', 'boolean']).optional(),
    caseSensitive: z.boolean().optional(),
    empty: z.enum(['first', 'last']).optional(),
  })).min(1).max(32),
})
export const conditionalTransformOperationSchema = z.object({
  type: z.literal('conditionalTransform'),
  column: columnRefSchema,
  condition: comparisonSchema,
  action: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('set-value'), value: z.string().max(1000) }),
    z.object({ kind: z.literal('replace'), find: z.string().min(1).max(1000), replace: z.string().max(1000), replaceAll: z.boolean().optional(), caseSensitive: z.boolean().optional() }),
  ]),
})

export const addCalculatedColumnOperationSchema = z.object({
  type: z.literal('addCalculatedColumn'),
  name: z.string().trim().min(1).max(80),
  expression: z.string().trim().min(1).max(1000),
}).strict()

export const operationSchema = z.discriminatedUnion('type', [
  trimOperationSchema,
  removeEmptyRowsOperationSchema,
  removeDuplicatesOperationSchema,
  handleMissingValuesOperationSchema,
  filterRowsOperationSchema,
  sortRowsOperationSchema,
  conditionalTransformOperationSchema,
  addCalculatedColumnOperationSchema,
])

export type ColumnRef = z.infer<typeof columnRefSchema>
export type TrimScope = z.infer<typeof trimScopeSchema>
export type TrimOperation = z.infer<typeof trimOperationSchema>
export type RemoveEmptyRowsOperation = z.infer<typeof removeEmptyRowsOperationSchema>
export type DuplicatesKeys = z.infer<typeof duplicatesKeysSchema>
export type RemoveDuplicatesOperation = z.infer<typeof removeDuplicatesOperationSchema>
export type MissingValuesAction = z.infer<typeof missingValuesActionSchema>
export type HandleMissingValuesOperation = z.infer<typeof handleMissingValuesOperationSchema>
export type FilterRowsOperation = z.infer<typeof filterRowsOperationSchema>
export type SortRowsOperation = z.infer<typeof sortRowsOperationSchema>
export type ConditionalTransformOperation = z.infer<typeof conditionalTransformOperationSchema>
export type AddCalculatedColumnOperation = z.infer<typeof addCalculatedColumnOperationSchema>
export type Operation = z.infer<typeof operationSchema>
