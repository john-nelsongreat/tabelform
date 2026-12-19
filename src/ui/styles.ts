/**
 * P16 D7: the density, focus and surface decisions every screen shares.
 *
 * These are class strings rather than CSS because Tailwind's utilities are the design system's
 * public surface: a screen that writes a raw palette utility renders correctly in light mode and
 * silently depends on the dark compat block instead. Control heights come from the density
 * tokens, and the 44 px coarse-pointer floor stays in `src/index.css` under `(pointer: coarse)`,
 * so no component repeats a touch-target literal.
 */

export const FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus'

/** Recovery actions inside an error panel keep the danger ring the panel is already using. */
export const FOCUS_RING_DANGER =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger'

/** A control inside a warning panel keeps the warning ring, so the panel never mixes families. */
export const FOCUS_RING_WARNING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-warning'

const CONTROL = `inline-flex items-center justify-center gap-2 rounded-md min-h-[var(--cs-control-h-compact)] text-sm disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`

export const BTN_SECONDARY = `${CONTROL} border border-line-strong px-3 py-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink`

/** A segmented view toggle: the pressed state takes the primary treatment. */
export const BTN_TOGGLE = `${BTN_SECONDARY} aria-pressed:bg-brand aria-pressed:text-on-brand`

export const BTN_PRIMARY = `${CONTROL} bg-brand px-4 py-2 font-medium text-on-brand hover:bg-brand-hover`

export const BTN_DANGER = `${CONTROL} border border-danger-border bg-surface px-3 py-1.5 text-danger hover:bg-danger-bg ${FOCUS_RING_DANGER}`

/** The confirmation control inside a warning panel: the warning border and ring, not the neutral ones. */
export const BTN_WARNING = `inline-flex items-center justify-center gap-2 rounded-md min-h-[var(--cs-control-h-compact)] border border-warning-border-strong bg-surface px-3 py-1.5 text-sm text-warning ${FOCUS_RING_WARNING}`

/** A titled panel: the summary, warnings and settings blocks all use this shape. */
export const CARD = 'rounded-lg border border-line bg-surface-muted p-4'

/** A card on the page surface, used where a panel holds interactive rows. */
export const PANEL = 'rounded-lg border border-line bg-surface p-4'

/** A card that carries no fill of its own, so the page background shows through. */
export const CARD_PLAIN = 'rounded-lg border border-line p-4'

/** A recessed sub-panel inside a card (rename form, step list). */
export const INSET = 'rounded-md border border-line bg-surface-muted p-3'

/** A confirmation notice: the brand family, not a separate "success" palette. */
export const NOTE =
  'rounded-md border border-brand-border bg-brand-soft px-3 py-2 text-sm font-medium text-brand-hover'

/** An in-page anchor. Under `(pointer: coarse)` the shell raises it to the 44 px floor. */
export const LINK = `rounded-sm font-medium text-ink underline underline-offset-2 ${FOCUS_RING}`

/** An anchor that lives inside a danger panel: it inherits the panel's colour and ring family. */
export const LINK_DANGER = `rounded-sm font-medium text-danger underline underline-offset-2 ${FOCUS_RING_DANGER}`

export const PANEL_STACK = 'flex flex-col gap-[var(--cs-gap-panel)]'

/** A section heading, with or without a leading icon. The row is flex because Tailwind's
 *  preflight gives an svg `display: block`, which would otherwise drop the icon onto its own
 *  line; a heading with only text is unaffected. */
export const SECTION_TITLE = 'flex items-center gap-2 text-lg font-semibold text-ink'

export const PROSE = 'text-ink'

export const PROSE_SMALL = 'text-sm text-ink-muted'

/** A form field: `control-border` is the token registered for a control's own outline, which has
 *  to hold 3:1 against the surface, unlike a decorative panel edge. */
export const FIELD = `block min-h-[var(--cs-control-h-compact)] rounded-md border border-control-border bg-surface px-2 py-1.5 text-sm text-ink ${FOCUS_RING}`

/** `aria-live` status and alert headings share the danger family, so the pair lives here. */
export const ALERT_CARD = 'rounded-lg border border-danger-border-strong bg-danger-soft p-4'

export const WARNING_CARD = 'rounded-lg border border-warning-border-mid bg-warning-soft p-4'
