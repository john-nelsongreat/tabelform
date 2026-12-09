import { BTN_WARNING } from '../styles'

interface ClearedNoticeProps {
  notice: string | null
  onDismiss: () => void
}

export function ClearedNotice({ notice, onDismiss }: ClearedNoticeProps) {
  return (
    <div
      role="status"
      aria-label="Session cleared notice"
      className={
        notice === null
          ? 'sr-only'
          : 'flex flex-wrap items-center gap-2 rounded-lg border border-warning-border-mid bg-warning-soft p-3 text-sm text-warning'
      }
    >
      {notice !== null && (
        <>
          <p>{notice}</p>
          <button
            type="button"
            onClick={onDismiss}
            className={BTN_WARNING}
          >
            Dismiss
          </button>
        </>
      )}
    </div>
  )
}
