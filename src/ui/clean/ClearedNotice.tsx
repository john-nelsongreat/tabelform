interface ClearedNoticeProps {
  notice: string
  onDismiss: () => void
}

export function ClearedNotice({ notice, onDismiss }: ClearedNoticeProps) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
    >
      <p>{notice}</p>
      <button
        type="button"
        onClick={onDismiss}
        className="rounded-md border border-amber-400 bg-white px-2 py-1 text-sm text-amber-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600"
      >
        Dismiss
      </button>
    </div>
  )
}
