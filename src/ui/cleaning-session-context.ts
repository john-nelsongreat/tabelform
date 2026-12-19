import { createContext, useContext } from 'react'

import type { ApplyOperationsResult, OperationError, StepReport } from '../core/operations/types'
import type { Operation } from '../core/schemas/operations'

export interface StepPreview {
  operation: Operation
  step: StepReport
}

export interface CleaningSessionValue {
  /** The user-built, ordered steps; empty while the imported data is being replaced. */
  operations: Operation[]
  /**
   * Working dataset and reports. Null while the imported file is reading/failing or while
   * steps are being applied; never a result that belongs to older steps.
   */
  result: ApplyOperationsResult | null
  isApplying: boolean
  preview: StepPreview | null
  previewErrors: OperationError[] | null
  /** Set when a new import cleared the steps, until the user dismisses it. */
  clearedNotice: string | null
  /** Set when the compute engine itself failed; no working data is available. */
  engineError: string | null
  /**
   * Compares an asynchronous result with the live session. The workspace subtree is keyed by
   * import revision and can unmount mid-save, so this lives in the provider instead of a
   * component-local ref.
   */
  isCurrentResult: (revision: number, operationsKey: string) => boolean
  addStep: (operation: Operation) => void
  removeStep: (index: number) => void
  clearSteps: () => void
  /**
   * Installs steps that already belong to a committed replay. They are applied through the
   * normal path, and no clearing notice is shown because the data and steps arrived together.
   */
  adoptSteps: (operations: Operation[], revision: number) => void
  showPreview: (operation: Operation) => void
  cancelPreview: () => void
  dismissNotice: () => void
}

export const CleaningSessionContext = createContext<CleaningSessionValue | null>(null)

export function useCleaningSession(): CleaningSessionValue {
  const value = useContext(CleaningSessionContext)
  if (value === null) {
    throw new Error('useCleaningSession must be used inside a CleaningSessionProvider')
  }
  return value
}
