import { BTN_WARNING } from '../styles'

interface ClearedNoticeProps {
  notice: string
  onDismiss: () => void
}

export function ClearedNotice({ notice, onDismiss }: ClearedNoticeProps) {
  return (
    <div
      role="status"
      aria-label="Session cleared notice"
      className="flex flex-wrap items-center gap-2 rounded-lg border border-warning-border-mid bg-warning-soft p-3 text-sm text-warning"
    >
      <p>{notice}</p>
      <button
        type="button"
        onClick={onDismiss}
        className={BTN_WARNING}
      >
        Dismiss
      </button>
    </div>
  )
}
