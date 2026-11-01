import { useLocation } from 'react-router-dom'

import { useImportSession } from './import-session-context'
import { CleaningWorkspace } from './clean/CleaningWorkspace'

interface ReplayNotice {
  recipeName: string
  fileName: string
}

function replayNoticeOf(state: unknown): ReplayNotice | null {
  if (typeof state !== 'object' || state === null) return null
  const notice = (state as { replayNotice?: unknown }).replayNotice
  if (typeof notice !== 'object' || notice === null) return null
  const { recipeName, fileName } = notice as { recipeName?: unknown; fileName?: unknown }
  if (typeof recipeName !== 'string' || typeof fileName !== 'string') return null
  return { recipeName, fileName }
}

/** A new import resets the builder and table state; the cleaning session keeps the shared steps. */
export function CleanPage() {
  const { importRevision } = useImportSession()
  const location = useLocation()
  const notice = replayNoticeOf(location.state)

  return (
    <>
      {notice !== null && (
        <p
          role="status"
          className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900"
        >
          {`Applied "${notice.recipeName}" to ${notice.fileName}. The recipe steps are in the cleaning workspace.`}
        </p>
      )}
      <CleaningWorkspace key={importRevision} />
    </>
  )
}
