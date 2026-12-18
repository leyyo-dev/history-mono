import { config, Inject, Injectable, logger, OnBootstrap, OnShutdown, tasks } from '@leyyo/core';
import { BrokerHost, brokers, type BrokerMessage, type Subscription } from '@leyyo/broker';
import { entityEventCheck, entityNames, EVENT_ID_HEADER } from '@leyyo/entity';
import { HistoryEventItems, type HistoryEvent } from '@leyyo/history-types';
import { SqlMigrateHost } from '@leyyo/sql-migrate';
import { HistoryConfig } from '../config/history.config.ts';
import { FQN } from '../namespace.ts';
import { historyHubEntities } from './history-hub-entities.ts';
import { HistoryStore } from './history-store.service.ts';

const log = logger.named(FQN.of('HistoryConsumer'));

/** The header the broker writes the correlation id of a message into. */
const CORRELATION_HEADER = 'correlation-id';

/**
 * Listens to the record events of the entities of `HISTORY_ENTITIES` and of those the hub names
 * (`historyHubEntities`, history-4) and keeps each in the store: at bootstrap, once the brokers are
 * open and the migrations ran, it subscribes to the five record topics of every entity
 * (`{entity}.record-created`, ...) as one consumer of the purpose `history`, from the oldest
 * message for a new group (`HISTORY_FROM_BEGINNING`). When the hub names another entity, the
 * consumer subscribes again with its topics added, in the same group, so what it kept is not read
 * again. Delivery is at least once: a second copy of an event (the same `event-id` header,
 * `EVENT_ID_HEADER` of `@leyyo/entity`) is dropped by the store. Data of another shape is logged
 * and skipped.
 */
@Injectable()
export class HistoryConsumer {
  @Inject(HistoryStore)
  private accessor _store!: HistoryStore;
  private _subscription: Subscription | undefined;
  /** The topics subscribed now, sorted and joined; `''` for none. */
  private _topicsKey = '';
  /** Stops listening to the hub's entities. */
  private _stopListening: (() => void) | undefined;
  /** The subscriptions in turn: a change of the hub waits for the one before it. */
  private _turn: Promise<void> = Promise.resolve();
  private _isStopped = false;

  /**
   * Subscribes to the record topics of every entity; not in a task of `leyyo run`.
   * @throws {DeveloperError} `leyyo.entity.invalid-topic-fqn` for an FQN of `HISTORY_ENTITIES`
   * whose topics a broker would refuse (one the hub names is logged and skipped).
   */
  @OnBootstrap({ after: [BrokerHost, SqlMigrateHost] })
  async subscribe(): Promise<void> {
    if (tasks.isTask) {
      return;
    }
    this._isStopped = false;
    // Checked here, so a wrong FQN of the configuration fails the start.
    for (const fqn of config.get(HistoryConfig).entities) {
      entityNames.assertTopics(fqn);
    }
    this._stopListening = historyHubEntities.onChange(() => {
      void this._follow();
    });
    await this._follow();
  }

  /** Stops the consumer before the brokers close. */
  @OnShutdown({ before: [BrokerHost] })
  async stop(): Promise<void> {
    this._isStopped = true;
    this._stopListening?.();
    this._stopListening = undefined;
    await this._turn;
    const subscription = this._subscription;
    this._subscription = undefined;
    this._topicsKey = '';
    await subscription?.stop();
  }

  /** The topics subscribed now, sorted. */
  get topics(): readonly string[] {
    return this._topicsKey === '' ? [] : this._topicsKey.split('\n');
  }

  /** Subscribes in its turn to the topics of the entities known now. */
  private _follow(): Promise<void> {
    const next = this._turn.then(() => this._resubscribe());
    // A failure is logged where it happens; the next turn starts anyway.
    this._turn = next.catch(() => undefined);
    return next;
  }

  /**
   * Subscribes to the topics of the entities of the configuration and of the hub, replacing the
   * subscription before it when they changed; without any entity nothing is subscribed.
   */
  private async _resubscribe(): Promise<void> {
    if (this._isStopped) {
      return;
    }
    const { entities, fromBeginning } = config.get(HistoryConfig);
    const all = [...new Set([...entities, ...historyHubEntities.entities])];
    const topics = this._topicsOf(all, new Set(entities));
    const key = [...topics].sort().join('\n');
    if (key === this._topicsKey) {
      return;
    }
    const before = this._subscription;
    this._subscription = undefined;
    await before?.stop();
    this._topicsKey = '';
    if (topics.size === 0) {
      log.info('history consumer waits for entities', { source: 'HISTORY_ENTITIES or the hub' });
      return;
    }
    try {
      this._subscription = await brokers.get().subscribe<unknown>({
        topics: [...topics],
        purpose: 'history',
        reason: 'keeps the history of records',
        fromBeginning,
        handler: (message) => this._keep(message),
      });
    } catch (e) {
      log.error('history consumer could not subscribe', { topics: topics.size, error: e });
      throw e;
    }
    this._topicsKey = key;
    log.info('history consumer subscribed', { entities: all.length, topics: topics.size });
  }

  /**
   * The record topics of the entities; an entity the hub named whose topics a broker would refuse
   * is logged and skipped (one of the configuration was checked at start).
   */
  private _topicsOf(entities: readonly string[], configured: ReadonlySet<string>): Set<string> {
    const topics = new Set<string>();
    for (const fqn of entities) {
      if (!configured.has(fqn)) {
        try {
          entityNames.assertTopics(fqn);
        } catch (e) {
          log.warn('an entity of the hub has no valid topics; skipped', { entity: fqn, error: e });
          continue;
        }
      }
      for (const event of HistoryEventItems) {
        topics.add(entityNames.eventTopic(fqn, event));
      }
    }
    return topics;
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
