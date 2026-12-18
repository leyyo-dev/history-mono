import { Config, Field } from '@leyyo/core';
import type { HistoryBrokerDriver } from '../history-broker-driver.ts';
import { FQN } from '../namespace.ts';

/** Whose history the service keeps and where it reads it from (`HISTORY_*`). */
@Config(FQN.of('HistoryConfig'), { prefix: 'HISTORY' })
export class HistoryConfig {
  /**
   * `HISTORY_ENTITIES`: the FQNs of the entities whose records the service keeps the history of,
   * separated by `;` (`velo.orders.Order;velo.catalog.Bike`), besides those the hub names
   * (`history.entities`, `history.entity-appeared`; history-4). At bootstrap it subscribes to the
   * five record topics of each. Empty, the default, the service follows the hub's entities alone.
   */
  @Field('List<leyyo.core.PlainText>')
  entities: string[] = [];
  /**
   * `HISTORY_FROM_BEGINNING`: a new consumer group starts at the oldest message the broker keeps,
   * so a new service keeps what was published before it started.
   */
  @Field('boolean')
  fromBeginning = true;
  /**
   * `HISTORY_BROKER_DRIVER`: the broker the events come from, `kafka`, `nats` or `rabbitmq`; the
   * driver reads its own keys (`BROKER_KAFKA_*`, ...). A broker the application attached before
   * the start (the memory broker of the tests) is kept.
   */
  @Field('leyyo.history.service.HistoryBrokerDriver')
  brokerDriver: HistoryBrokerDriver = 'kafka';
  /**
   * `HISTORY_RETENTION_DAYS`: how many days an entry is kept, by the time of its event (`at`); a
   * daily job (`HistoryRetentionScheduler`, 03:00 UTC) deletes the older ones. `0`, the default,
   * keeps every entry.
   */
  @Field('leyyo.core.Integer')
  retentionDays = 0;
}
