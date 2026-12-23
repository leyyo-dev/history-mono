// leyyo-define:literal
const ITEMS = ['required', 'when-ready', 'off'] as const;
/**
 * How the reader treats protected values (`@Pii`, `@Encrypted` fields of `@InHistory`):
 * `required` opens them for a caller with `history:read-protected` and stops the start when the
 * process has no key ring of `@leyyo/protect`; `when-ready` opens them when a key ring is there
 * and keeps the payloads when it is not (the history service); `off` never opens them.
 */
export type HistoryRevealMode = (typeof ITEMS)[number];
/** Every value of `HistoryRevealMode`. */
export const HistoryRevealModeItems: readonly [HistoryRevealMode, ...HistoryRevealMode[]] = ITEMS;
