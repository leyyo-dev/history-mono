import { config, Inject, Injectable, logger, OnBootstrap, OnShutdown, tasks } from '@leyyo/core';
import { BrokerHost, brokers, type BrokerMessage, type Subscription } from '@leyyo/broker';
import { entityEventCheck, entityNames, EVENT_ID_HEADER } from '@leyyo/entity';
import { HistoryEventItems, type HistoryEvent } from '@leyyo/history-types';
import { SqlMigrateHost } from '@leyyo/sql-migrate';
import { HistoryConfig } from '../config/history.config.ts';
import { FQN } from '../namespace.ts';
import { HistoryStore } from './history-store.service.ts';

const log = logger.named(FQN.of('HistoryConsumer'));

/** The header the broker writes the correlation id of a message into. */
const CORRELATION_HEADER = 'correlation-id';

/**
 * Listens to the record events of the entities of `HISTORY_ENTITIES` and keeps each in the store:
 * at bootstrap, once the brokers are open and the migrations ran, it subscribes to the five record
 * topics of every entity (`{entity}.record-created`, ...) as one consumer of the purpose `history`,
 * from the oldest message for a new group (`HISTORY_FROM_BEGINNING`). Delivery is at least once:
 * a second copy of an event (the same `event-id` header, `EVENT_ID_HEADER` of `@leyyo/entity`) is
 * dropped by the store. Data of another shape is logged and skipped.
 */
@Injectable()
export class HistoryConsumer {
  @Inject(HistoryStore)
  private accessor _store!: HistoryStore;
  private _subscription: Subscription | undefined;

  /**
   * Subscribes to the record topics of every entity; not in a task of `leyyo run`.
   * @throws {DeveloperError} `leyyo.entity.invalid-topic-fqn` for an FQN whose topics a broker
   * would refuse.
   */
  @OnBootstrap({ after: [BrokerHost, SqlMigrateHost] })
  async subscribe(): Promise<void> {
    if (tasks.isTask) {
      return;
    }
    const { entities, fromBeginning } = config.get(HistoryConfig);
    const topics = new Set<string>();
    for (const fqn of entities) {
      entityNames.assertTopics(fqn);
      for (const event of HistoryEventItems) {
        topics.add(entityNames.eventTopic(fqn, event));
      }
    }
    this._subscription = await brokers.get().subscribe<unknown>({
      topics: [...topics],
      purpose: 'history',
      reason: 'keeps the history of records',
      fromBeginning,
      handler: (message) => this._keep(message),
    });
    log.info('history consumer subscribed', { entities: entities.length, topics: topics.size });
  }

  /** Stops the consumer before the brokers close. */
  @OnShutdown({ before: [BrokerHost] })
  async stop(): Promise<void> {
    const subscription = this._subscription;
    this._subscription = undefined;
    await subscription?.stop();
  }

  /** Keeps one event; an event of another topic or another shape is skipped. */
  private async _keep(message: BrokerMessage): Promise<void> {
    const event = this._eventOf(message.topic);
    if (event === undefined || !entityEventCheck.isRecord(message.topic, message.data)) {
      return;
    }
    const isNew = await this._store.add(event, message.data, {
      correlationId: message.headers[CORRELATION_HEADER],
      eventId: message.headers[EVENT_ID_HEADER],
    });
    if (!isNew) {
      log.debug('a second copy of an event is dropped', {
        topic: message.topic,
        revision: message.data.revision,
      });
    }
  }

  /** The record event of a topic, or `undefined` for another one. */
  private _eventOf(topic: string): HistoryEvent | undefined {
    const event = entityNames.eventOf(topic);
    return HistoryEventItems.find((e) => e === event);
  }
}
