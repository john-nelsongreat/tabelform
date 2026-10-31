import { useImportSession } from './import-session-context'
import { CleaningWorkspace } from './clean/CleaningWorkspace'

/** A new import resets the builder and table state; the cleaning session keeps the shared steps. */
export function CleanPage() {
  const { importRevision } = useImportSession()
  return <CleaningWorkspace key={importRevision} />
}
