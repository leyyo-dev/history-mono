import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hub, packageAssets, type HookTransport } from '@leyyo/core';
import { testMatch } from '@leyyo/core/testing';
import { brokers } from '@leyyo/broker';
import { BrokerMemory } from '@leyyo/broker/testing';
import { entityNames, EVENT_ID_HEADER, type EntityEventData } from '@leyyo/entity';
import { HistoryEventItems, type HistoryEntry, type HistoryEvent } from '@leyyo/history-types';
import { TestSecurityProvider } from '@leyyo/security/testing';
import { SqlSqlite } from '@leyyo/sql-sqlite';
import { vitestKit } from '@leyyo/test/vitest';
import { veloFactories, veloFqns } from '@leyyo/test-velo';
import { HistoryConsumer, historyHubEntities } from '../src/index.ts';

const BIKE = veloFqns.bike;
const ORDER = veloFqns.order;
const ASSETS = fileURLToPath(new URL('../src/assets', import.meta.url));

/**
 * The central application behind the hub, in memory: it answers `history.entities` with
 * `entities` and hands what it sends down to the consumers of its channels.
 */
class FakeHub implements HookTransport {
  entities: unknown = { entities: [BIKE] };
  readonly asked: string[] = [];
  private readonly _handlers = new Map<string, ((data: unknown) => Promise<void>)[]>();

  send(): Promise<void> {
    return Promise.resolve();
  }

  request<R>(channel: string): Promise<R> {
    this.asked.push(channel);
    return Promise.resolve((channel === 'history.entities' ? this.entities : {}) as R);
  }

  consume(
    channel: string,
    handler: (data: unknown) => Promise<void>,
  ): Promise<() => Promise<void>> {
    this._handlers.set(channel, [...(this._handlers.get(channel) ?? []), handler]);
    return Promise.resolve(() => {
      this._handlers.delete(channel);
      return Promise.resolve();
    });
  }

  /** Sends a message down a channel, as the central application does. */
  async down(channel: string, data: object): Promise<void> {
    for (const handler of this._handlers.get(channel) ?? []) {
      await handler(data);
    }
  }
}

const central = new FakeHub();

// No HISTORY_ENTITIES: the service follows the entities of the hub alone.
const app = vitestKit.useTestApp({
  config: { DEPLOY_ENV: 'test', SQL_MIGRATE_ON_START: 'true' },
  http: { contextPath: 'history-service' },
  setup: () => {
    packageAssets.useAppDir(ASSETS);
    SqlSqlite.create().configure({ file: ':memory:' }).attach();
    BrokerMemory.create().configure({}).attach();
    TestSecurityProvider.create()
      .test({ identity: { sub: 'u1', permissions: ['history:read'] } })
      .attach();
    hub.use(central);
  },
});

const broker = (): BrokerMemory => {
  const found = brokers.get();
  assert.ok(found instanceof BrokerMemory);
  return found;
};

/** Publishes a `record-created` event of a record, as the outbox relay does, and waits for it. */
const publishCreated = async (entity: string, id: string): Promise<void> => {
  const data: EntityEventData = { entity, id, revision: 1, at: new Date().toISOString(), by: {} };
  await broker().publish(entityNames.eventTopic(entity, 'record-created' satisfies HistoryEvent), {
    key: `${entity}:${id}`,
    data,
    headers: { [EVENT_ID_HEADER]: randomUUID() },
  });
  await broker().drain();
};

/** The history of a record, as the route answers it. */
const historyOf = async (entity: string, id: string): Promise<HistoryEntry[]> => {
  const reply = await app().inject({
    method: 'GET',
    path: `/history-service/histories/${entity}/${id}`,
  });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  return (reply.body as { items: HistoryEntry[] }).items;
};

/** The topics the consumer follows, once its subscriptions settled. */
const topicsNow = async (): Promise<readonly string[]> => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  return app().get(HistoryConsumer).topics;
};

describe('the entities from the hub', () => {
  test('[history-t51] at start the service follows the entities the hub answers', async () => {
    assert.ok(central.asked.includes('history.entities'));
    testMatch.same(historyHubEntities.entities, [BIKE]);
    testMatch.same(
      await topicsNow(),
      HistoryEventItems.map((e) => entityNames.eventTopic(BIKE, e)).sort(),
    );
    const bike = veloFactories.bikes.make();
    await publishCreated(BIKE, bike.id);
    assert.equal((await historyOf(BIKE, bike.id)).length, 1);
  });

  test('[history-t52] an entity that appears is followed at once, from the beginning; the entities before it stay', async () => {
    const order = veloFactories.orders.make();
    // Before it appears, nobody listens to its topics.
    await publishCreated(ORDER, order.id);
    assert.equal((await historyOf(ORDER, order.id)).length, 0);
    await central.down('history.entity-appeared', { entity: ORDER });
    const topics = await topicsNow();
    assert.ok(topics.includes(entityNames.eventTopic(ORDER, 'record-created')));
    assert.ok(topics.includes(entityNames.eventTopic(BIKE, 'record-created')));
    // The event published before it appeared is read from the beginning (HISTORY_FROM_BEGINNING).
    assert.equal((await historyOf(ORDER, order.id)).length, 1);
    await publishCreated(ORDER, order.id);
    assert.equal((await historyOf(ORDER, order.id)).length, 2);
    const bike = veloFactories.bikes.make();
    await publishCreated(BIKE, bike.id);
    assert.equal((await historyOf(BIKE, bike.id)).length, 1);
    // Named again, it changes nothing.
    await central.down('history.entity-appeared', { entity: ORDER });
    assert.equal((await topicsNow()).length, 10);
  });

  test('[history-t53] data of another shape and an FQN without valid topics are skipped', async () => {
    const before = await topicsNow();
    await central.down('history.entity-appeared', { entity: 42 });
    await central.down('history.entity-appeared', {});
    historyHubEntities.replace({ entities: 'velo.catalog.Bike' });
    historyHubEntities.replace({ entities: [BIKE, ''] });
    testMatch.same(await topicsNow(), before);
    // An FQN whose topics a broker would refuse is left out; the others are followed.
    await central.down('history.entity-appeared', { entity: 'velo.catalog.Bad Name' });
    testMatch.same(await topicsNow(), before);
    assert.ok(historyHubEntities.entities.includes('velo.catalog.Bad Name'));
  });
});
