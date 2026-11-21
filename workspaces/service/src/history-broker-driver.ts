// leyyo-define:literal
const ITEMS = ['kafka', 'nats', 'rabbitmq'] as const;
/** The broker driver the service consumes the record events with (`HISTORY_BROKER_DRIVER`). */
export type HistoryBrokerDriver = (typeof ITEMS)[number];
/** Every value of `HistoryBrokerDriver`. */
export const HistoryBrokerDriverItems: readonly [HistoryBrokerDriver, ...HistoryBrokerDriver[]] =
  ITEMS;
