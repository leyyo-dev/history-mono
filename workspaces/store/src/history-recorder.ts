import { asl, container, logger } from '@leyyo/core';
import {
  entityEventCheck,
  entityNames,
  EVENT_ID_HEADER,
  type OutboxEvent,
  type OutboxHandler,
} from '@leyyo/entity';
import { HistoryEventItems, type HistoryEvent } from '@leyyo/history-types';
import { HistoryStore } from './history-store.ts';
import { FQN } from './namespace.ts';

const log = logger.named(FQN.of('HistoryRecorder'));

/** The header a broker writes the correlation id of a message into. */
const CORRELATION_HEADER = 'correlation-id';

/**
 * A record event as it arrives: the topic it came on, its data and its headers. A message of
 * `@leyyo/broker` (`BrokerMessage`) has this shape.
 */
export interface HistoryEventMessage {
  /** The topic of the event, `{entity}.record-created` and the like (`entityNames.eventTopic`). */
  readonly topic: string;
  /** What the event says, `EntityEventData` of `@leyyo/entity`; checked before it is kept. */
  readonly data: unknown;
  /**
   * The headers of the message: `event-id` (`EVENT_ID_HEADER` of `@leyyo/entity`), the id a second
   * copy is dropped by, and `correlation-id`, the request that wrote the record.
   */
  readonly headers?: Readonly<Record<string, string | undefined>>;
}

/**
 * Keeps the record events of `@leyyo/entity` in the history store of the process, the one path of
 * every way an event arrives:
 *
 * - from a broker: the consumer hands each message to `take(message)` (the history service does);
 * - without a broker: the recorder is a handler of the entity outbox,
 *   `EntityOutbox.create().configure({ handlers: [new HistoryRecorder()] }).attach()` of
 *   `@leyyo/entity/outbox`, so the relay calls `handle(topic, data, meta)` in the process;
 * - by hand: `take({ topic, data })` from the application's own code.
 *
 * Only the five record topics are kept (`HistoryEventItems`); an event of another topic or of
 * another shape is skipped. A rejection of the store reaches the caller, so a relay or a broker
 * tries the event again; a second copy is dropped by the store.
 */
export class HistoryRecorder implements OutboxHandler {
  /**
   * Keeps one event.
   * @returns whether it was kept as a new entry: `false` for an event of another topic or shape
   * and for a second copy.
   */
  async take(message: HistoryEventMessage): Promise<boolean> {
    const event = this._eventOf(message.topic);
    if (event === undefined || !entityEventCheck.isRecord(message.topic, message.data)) {
      return false;
    }
    const isNew = await container.get(HistoryStore).add(event, message.data, {
      correlationId: message.headers?.[CORRELATION_HEADER],
      eventId: message.headers?.[EVENT_ID_HEADER],
    });
    if (!isNew) {
      log.debug('a second copy of an event is dropped', {
        topic: message.topic,
        revision: message.data.revision,
      });
    }
    return isNew;
  }

  /**
   * Keeps one event of the entity outbox, as its handler in the process. The correlation id is the
   * one of the running context (the relay sends an event in a context of the call that wrote it).
   * @param topic The topic of the event.
   * @param data What the event says.
   * @param meta What the relay says about the event (`OutboxEventMeta` of `@leyyo/entity`, typed
   * here by its shape, so the recorder also compiles with an `@leyyo/entity` whose handler has no
   * third parameter).
   * @param meta.eventId The id the entry is kept under, the `event-id` header of the broker path.
   * Without it (a relay of an older `@leyyo/entity`, a call by hand) the entry is kept under the
   * key of its fields (entity, record, revision, event, isolation): a copy is still dropped, and
   * a record removed and created again under the same id keeps only the first of two events with
   * the same key.
   */
  async handle(
    topic: string,
    data: OutboxEvent['data'],
    meta?: { readonly eventId?: string | undefined },
  ): Promise<void> {
    const headers: Record<string, string> = {};
    const correlationId = asl.correlationId;
    if (correlationId !== undefined) {
      headers[CORRELATION_HEADER] = correlationId;
    }
    if (meta?.eventId !== undefined) {
      headers[EVENT_ID_HEADER] = meta.eventId;
    }
    await this.take({ topic, data, headers });
  }

  /** The record event of a topic, or `undefined` for another one. */
  private _eventOf(topic: string): HistoryEvent | undefined {
    const event = entityNames.eventOf(topic);
    return HistoryEventItems.find((e) => e === event);
  }
}
