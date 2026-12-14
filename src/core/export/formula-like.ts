/**
 * Export-facing aliases for the shared formula-like detection.
 *
 * The implementation lives in `src/core/shared/formula-like.ts` so shared
 * dataset services and CSV export use the same rules. Existing export imports
 * keep this path to avoid changing CSV module boundaries.
 */
export type { FormulaExample, FormulaSummary } from '../shared/formula-like.ts'
export { isFormulaLike, summarizeFormulaLike } from '../shared/formula-like.ts'
