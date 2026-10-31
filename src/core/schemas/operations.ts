import { z } from 'zod'

/**
 * Recipes and operations reference a column by its trimmed header text plus the 1-based
 * occurrence among columns that share that text. An empty name and every synthetic column
 * are deliberately not expressible: they cannot be selected by name (BEHAVIOR section 10).
 */
export const columnRefSchema = z.object({
  name: z.string().min(1, 'A column name is required.'),
  occurrence: z.number().int().min(1, 'The occurrence must be a whole number of 1 or more.'),
})

const columnsScopeSchema = z
  .object({
    kind: z.literal('columns'),
    columns: z.array(columnRefSchema).min(1, 'Choose at least one column.'),
  })
  .superRefine((scope, context) => {
    const seen = new Set<string>()
    for (const [index, column] of scope.columns.entries()) {
      const key = `${column.name}\u0000${column.occurrence}`
      if (seen.has(key)) {
        context.addIssue({
          code: 'custom',
          path: ['columns', index],
          message: 'Each column can appear only once in a scope.',
        })
      }
      seen.add(key)
    }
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

/**
 * The operation union is discriminated on `type`. Future operations (remove duplicates,
 * handle missing values) are added as new members without changing the existing shapes.
 */
export const operationSchema = z.discriminatedUnion('type', [
  trimOperationSchema,
  removeEmptyRowsOperationSchema,
])

export type ColumnRef = z.infer<typeof columnRefSchema>
export type TrimScope = z.infer<typeof trimScopeSchema>
export type TrimOperation = z.infer<typeof trimOperationSchema>
export type RemoveEmptyRowsOperation = z.infer<typeof removeEmptyRowsOperationSchema>
export type Operation = z.infer<typeof operationSchema>
