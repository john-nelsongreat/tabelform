import { useLocation } from 'react-router-dom'

import { useCleaningSession } from './cleaning-session-context'
import { useImportSession } from './import-session-context'
import { CleaningWorkspace } from './clean/CleaningWorkspace'
import { ClearedNotice } from './clean/ClearedNotice'
import { NOTE } from './styles'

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
  const { clearedNotice, dismissNotice } = useCleaningSession()
  const location = useLocation()
  const notice = replayNoticeOf(location.state)

  return (
    <>
      <p
        role="status"
        aria-label="Applied recipe notice"
        className={notice === null ? 'sr-only' : NOTE}
      >
        {notice === null
          ? ''
          : `Applied "${notice.recipeName}" to ${notice.fileName}. The recipe steps are in the cleaning workspace.`}
      </p>
      <ClearedNotice notice={clearedNotice} onDismiss={dismissNotice} />
      <CleaningWorkspace key={importRevision} />
    </>
  )
}
