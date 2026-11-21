// samet-define:literal
const ITEMS = [
  'record-created',
  'record-updated',
  'record-trashed',
  'record-recovered',
  'record-removed',
] as const;
/**
 * What happened to a record, one of the five lifecycle events of leyyo/entity-mono: it was
 * created, updated, moved to the trash, brought back from it, or deleted for good. Each comes on a
 * topic of its entity, `{entity}.{event}`.
 */
export type HistoryEvent = (typeof ITEMS)[number];
/** Every value of `HistoryEvent`. */
export const HistoryEventItems: readonly [HistoryEvent, ...HistoryEvent[]] = ITEMS;
