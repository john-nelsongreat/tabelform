/**
 * B6.6 release gate.
 *
 * This remains hard-disabled until the owner approves production write-back
 * after compatibility, desktop/device and acceptance evidence is complete.
 * A Vite environment flag alone can never enable the feature.
 */
export const EXISTING_WORKBOOK_WRITEBACK_RELEASE_APPROVED = false as const

export function isExistingWorkbookWritebackEnabled(): boolean {
  return (
    EXISTING_WORKBOOK_WRITEBACK_RELEASE_APPROVED &&
    import.meta.env.VITE_ENABLE_EXISTING_XLSX_WRITEBACK === 'true'
  )
}
