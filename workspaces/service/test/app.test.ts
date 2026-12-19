import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { asl, packageAssets } from '@leyyo/core';
import { testMatch } from '@leyyo/core/testing';
import { brokers } from '@leyyo/broker';
import { BrokerMemory } from '@leyyo/broker/testing';
import { entityNames, EVENT_ID_HEADER, type EntityEventData } from '@leyyo/entity';
import { HistoryRecordQuery, HistoryRemote } from '@leyyo/history-contracts';
import { dataProtection } from '@leyyo/protect';
import { TestSecurityProvider } from '@leyyo/security/testing';
import type { HistoryEntry, HistoryEvent } from '@leyyo/history-types';
import type { HttpReply } from '@leyyo/server';
import { sqls } from '@leyyo/sql';
import { SqlSqlite } from '@leyyo/sql-sqlite';
import { vitestKit } from '@leyyo/test/vitest';
import { veloFactories, veloFqns, veloPeople } from '@leyyo/test-velo';
import { scheduler } from '@leyyo/scheduler';
import { HistoryRetentionScheduler, HistoryStore } from '../src/index.ts';

type Json = Record<string, unknown>;

const BIKE = veloFqns.bike;
const ORDER = veloFqns.order;
/** The assets of the service: its migrations. */
const ASSETS = fileURLToPath(new URL('../src/assets', import.meta.url));
/** A branch manager of Velo, who writes the records in these tests. */
const DEFNE = veloPeople.find((p) => p.id === 'defne-yildirim')?.id ?? '';
/** The client the staff works with. */
const CLIENT = 'velo-backoffice';
/** The permission that reads the history (`this:read` of the service, project group `history`). */
const READ = 'history:read';
/** The permission that shows protected values in clear. */
const READ_PROTECTED = 'history:read-protected';

const app = vitestKit.useTestApp({
  config: {
    DEPLOY_ENV: 'test',
    HISTORY_ENTITIES: `${BIKE};${ORDER}`,
    HISTORY_REMOTE_BASE_URL: 'https://history.test/history-service',
    SQL_MIGRATE_ON_START: 'true',
    // The key ring of the protected values that entity-mono writes (`@Pii`, `@Encrypted`).
    PROTECT_MASTER_KEYS: randomBytes(32).toString('base64'),
  },
  http: { contextPath: 'history-service' },
  remote: true,
  // The memory drivers: the setup of the application keeps what is attached before the start.
  setup: () => {
    packageAssets.useAppDir(ASSETS);
    SqlSqlite.create().configure({ file: ':memory:' }).attach();
    BrokerMemory.create().configure({}).attach();
    dataProtection.attachMemory();
    // The caller of the routes: a member of the staff who may read the history.
    TestSecurityProvider.create()
      .test({ identity: { sub: DEFNE, permissions: [READ] } })
      .attach();
  },
});

/** The memory broker of the test. */
const broker = (): BrokerMemory => {
  const found = brokers.get();
  assert.ok(found instanceof BrokerMemory);
  return found;
};

/** A minute after the morning of the tests, `n` minutes later. */
const minute = (n: number): string => new Date(Date.UTC(2026, 10, 20, 9, n)).toISOString();

/**
 * Publishes a record event as the outbox relay of leyyo/entity-mono does, and waits for it; in
 * the context of a request with `correlationId` when given, which the broker writes into the
 * message's `correlation-id` header. `eventId` is the `event-id` header of the relay (a new one
 * when not given); `null` publishes without it, as a producer before @leyyo/entity 2.0.40 does.
 */
const publish = async (
  event: HistoryEvent,
  data: EntityEventData,
  correlationId?: string,
  eventId: string | null = randomUUID(),
): Promise<void> => {
  const produce = (): Promise<void> =>
    broker().publish(entityNames.eventTopic(data.entity, event), {
      key: `${data.entity}:${data.id}`,
      data,
      ...(eventId === null ? {} : { headers: { [EVENT_ID_HEADER]: eventId } }),
    });
  await (correlationId === undefined ? produce() : asl.run('http', produce, { correlationId }));
  await broker().drain();
};

/**
 * Sends a request to the application's in-memory server, below its context path, as the staff
 * member of the provider's identity, or as the caller of `permissions` when given.
 */
const send = (
  method: 'GET' | 'POST',
  path: string,
  body?: Json,
  permissions?: string[],
): Promise<HttpReply> =>
  app().inject({
    method,
    path: `/history-service${path}`,
    ...(body === undefined ? {} : { body }),
    ...(permissions === undefined
      ? {}
      : { headers: TestSecurityProvider.header({ sub: DEFNE, permissions }) }),
  });

/** The list answer of a reply. */
const listOf = (reply: HttpReply): { items: HistoryEntry[]; pagination: Json } => {
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  return reply.body as { items: HistoryEntry[]; pagination: Json };
};

/** The history of a record, as the route answers it. */
const historyOf = async (
  entity: string,
  id: string,
  query = '',
): Promise<{ items: HistoryEntry[]; pagination: Json }> =>
  listOf(await send('GET', `/histories/${entity}/${id}${query}`));

/** A bike of Velo's catalog, written by Defne: created, updated, trashed, recovered, removed. */
const bike = veloFactories.bikes.make();
const lifecycleOf = (id: string): [HistoryEvent, EntityEventData][] => [
  [
    'record-created',
    {
      entity: BIKE,
      id,
      revision: 1,
      at: minute(1),
      by: { client: CLIENT, user: DEFNE },
      isSystem: false,
      values: { status: { after: 'in-stock' }, colour: { after: bike.colour } },
    },
  ],
  [
    'record-updated',
    {
      entity: BIKE,
      id,
      revision: 2,
      at: minute(2),
      by: { client: CLIENT, user: DEFNE },
      isSystem: false,
      fields: ['status'],
      values: { status: { before: 'in-stock', after: 'sold' } },
    },
  ],
  [
    'record-trashed',
    {
      entity: BIKE,
      id,
      revision: 3,
      at: minute(3),
      by: { client: CLIENT, user: DEFNE },
      trashId: 'trash-1',
    },
  ],
  [
    'record-recovered',
    {
      entity: BIKE,
      id,
      revision: 4,
      at: minute(4),
      by: { client: CLIENT, user: DEFNE },
      trashId: 'trash-1',
    },
  ],
  // The trash purge deletes it for good: a system write without a caller.
  ['record-removed', { entity: BIKE, id, revision: 5, at: minute(5), by: {}, isSystem: true }],
];

describe('the record events are kept', () => {
  test('[history-t8] the lifecycle of a bike ends up as its history, the newest first', async () => {
    for (const [event, data] of lifecycleOf(bike.id)) {
      await publish(event, data);
    }
    const { items, pagination } = await historyOf(BIKE, bike.id);
    testMatch.same(
      items.map((i) => i.event),
      ['record-removed', 'record-recovered', 'record-trashed', 'record-updated', 'record-created'],
    );
    testMatch.same(pagination, { limit: 20, offset: 0, total: 5 });
    const updated = items.find((i) => i.event === 'record-updated');
    testMatch.like(updated, {
      entity: BIKE,
      recordId: bike.id,
      revision: 2,
      at: minute(2),
      by: { client: CLIENT, user: DEFNE },
      isSystem: false,
      fields: ['status'],
      values: { status: { before: 'in-stock', after: 'sold' } },
    });
    testMatch.like(items[0], { by: {}, isSystem: true });
    assert.equal(items.find((i) => i.event === 'record-trashed')?.trashId, 'trash-1');
  });

  test('[history-t9] a second copy of an event is kept once', async () => {
    const other = veloFactories.bikes.make();
    const [[event, data]] = lifecycleOf(other.id) as [[HistoryEvent, EntityEventData]];
    const eventId = randomUUID();
    await publish(event, data, undefined, eventId);
    await publish(event, data, undefined, eventId);
    const { items, pagination } = await historyOf(BIKE, other.id);
    assert.equal(items.length, 1);
    assert.equal(pagination['total'], 1);
  });

  test('[history-t36] a record removed and created again under the same id keeps the events of both', async () => {
    const other = veloFactories.bikes.make();
    const [created, , , , removed] = lifecycleOf(other.id);
    assert.ok(created !== undefined && removed !== undefined);
    await publish(...created);
    await publish(...removed);
    // The same id again, from revision 1: the same entity, record, revision and event, its own id.
    await publish(created[0], { ...created[1], at: minute(10) });
    const { items } = await historyOf(BIKE, other.id);
    testMatch.same(
      items.map((i) => [i.event, i.revision, i.at]),
      [
        ['record-created', 1, minute(10)],
        ['record-removed', 5, minute(5)],
        ['record-created', 1, minute(1)],
      ],
    );
  });

  test('[history-t37] an event without an event id (an older producer) is still kept once', async () => {
    const other = veloFactories.bikes.make();
    const [[event, data]] = lifecycleOf(other.id) as [[HistoryEvent, EntityEventData]];
    await publish(event, data, undefined, null);
    await publish(event, data, undefined, null);
    await publish(event, { ...data, isolation: { branch: 'kadikoy' } }, undefined, null);
    // One entry per isolation: the global one and the one of the branch.
    assert.equal((await historyOf(BIKE, other.id, '?isolation={}')).pagination['total'], 1);
    const branch = `?isolation=${encodeURIComponent('{"branch":"kadikoy"}')}`;
    assert.equal((await historyOf(BIKE, other.id, branch)).pagination['total'], 1);
  });

  test('[history-t39] the id of an event without one is the key migration V005 gave the older rows', async () => {
    const other = veloFactories.bikes.make();
    const [[event, data]] = lifecycleOf(other.id) as [[HistoryEvent, EntityEventData]];
    await publish(event, { ...data, isolation: { branch: 'kadikoy' } }, undefined, null);
    const { rows } = await sqls
      .get()
      .execute<{ event_id: string; key: string }>(
        "SELECT event_id, 'key:' || entity || '|' || record_id || '|' || CAST(revision AS TEXT) || " +
          "'|' || event || '|' || COALESCE(isolation, '') AS key FROM histories WHERE record_id = ?",
        [other.id],
      );
    testMatch.same(rows, [
      {
        event_id: `key:${BIKE}|${other.id}|1|record-created|{"branch":"kadikoy"}`,
        key: `key:${BIKE}|${other.id}|1|record-created|{"branch":"kadikoy"}`,
      },
    ]);
  });

  test('[history-t43] migration V006 gives the rows kept before it their sorted isolation key', async () => {
    const older = veloFactories.bikes.make();
    const [[event, data]] = lifecycleOf(older.id) as [[HistoryEvent, EntityEventData]];
    await publish(event, { ...data, isolation: { region: 'eu', branch: 'kadikoy' } });
    const db = sqls.get();
    // As a row kept before V006: its isolation in the producer's order, no key.
    await db.execute("UPDATE histories SET isolation_key = '' WHERE record_id = ?", [older.id]);
    const migration = readFileSync(
      fileURLToPath(
        new URL(
          '../src/assets/migrations/sqlite/main/V006__histories_isolation_key.sql',
          import.meta.url,
        ),
      ),
      'utf8',
    );
    const update = /UPDATE histories[\s\S]*?;/.exec(migration)?.[0];
    assert.ok(update !== undefined);
    await db.execute(update, []);
    const { rows } = await db.execute<{ isolation_key: string }>(
      'SELECT isolation_key FROM histories WHERE record_id = ?',
      [older.id],
    );
    testMatch.same(rows, [{ isolation_key: '{"branch":"kadikoy","region":"eu"}' }]);
  });

  test('[history-t35] the same event of one record id in two isolations is kept for each', async () => {
    const other = veloFactories.bikes.make();
    const [[event, data]] = lifecycleOf(other.id) as [[HistoryEvent, EntityEventData]];
    await publish(event, { ...data, isolation: { branch: 'kadikoy' } }, undefined, null);
    await publish(event, { ...data, isolation: { branch: 'besiktas' } }, undefined, null);
    const { items } = await send('POST', '/histories/filter', {
      where: [{ name: 'recordId', op: 'eq', values: [other.id] }],
    }).then(listOf);
    assert.equal(items.length, 2);
  });

  test('[history-t41] the history of a record is read in its isolation; another tenant never sees it', async () => {
    const shared = veloFactories.bikes.make();
    const [[event, data]] = lifecycleOf(shared.id) as [[HistoryEvent, EntityEventData]];
    // Two tenants hold a record of the same id (a counter id).
    await publish(event, { ...data, isolation: { branch: 'kadikoy' } });
    await publish(event, {
      ...data,
      isolation: { branch: 'besiktas' },
      revision: 1,
      at: minute(7),
    });
    const kadikoy = await historyOf(
      BIKE,
      shared.id,
      `?isolation=${encodeURIComponent('{"branch":"kadikoy"}')}`,
    );
    testMatch.same(
      kadikoy.items.map((i) => i.isolation),
      [{ branch: 'kadikoy' }],
    );
    // The abuse case: without the isolation the read never answers both tenants' entries.
    const both = await send('GET', `/histories/${BIKE}/${shared.id}`);
    assert.equal(both.status, 400);
    testMatch.like(both.body, {
      name: 'leyyo.core.BadRequestError',
      params: { field: 'isolation' },
    });
    // A tenant without entries of the id reads an empty history, not another tenant's.
    const moda = await historyOf(
      BIKE,
      shared.id,
      `?isolation=${encodeURIComponent('{"branch":"moda"}')}`,
    );
    assert.equal(moda.pagination['total'], 0);
    const bad = await send('GET', `/histories/${BIKE}/${shared.id}?isolation=not-json`);
    assert.equal(bad.status, 400);
  });

  test('[history-t42] the isolation key sorts the names, so the order of the values never splits a record', async () => {
    const twoNames = veloFactories.bikes.make();
    const [[event, data]] = lifecycleOf(twoNames.id) as [[HistoryEvent, EntityEventData]];
    await publish(event, { ...data, isolation: { region: 'eu', branch: 'kadikoy' } });
    const read = await historyOf(
      BIKE,
      twoNames.id,
      `?isolation=${encodeURIComponent('{"branch":"kadikoy","region":"eu"}')}`,
    );
    assert.equal(read.pagination['total'], 1);
    // One isolation only: the read without it still answers.
    assert.equal((await historyOf(BIKE, twoNames.id)).pagination['total'], 1);
    const filtered = await send('POST', '/histories/filter', {
      where: [
        { name: 'recordId', op: 'eq', values: [twoNames.id] },
        { name: 'isolation', op: 'eq', values: [{ region: 'eu', branch: 'kadikoy' }] },
      ],
    }).then(listOf);
    assert.equal(filtered.items.length, 1);
    const other = await send('POST', '/histories/filter', {
      where: [
        { name: 'recordId', op: 'eq', values: [twoNames.id] },
        { name: 'isolation', op: 'eq', values: [{ branch: 'moda' }] },
      ],
    }).then(listOf);
    assert.equal(other.items.length, 0);
  });

  test('[history-t10] an event of another shape is skipped, the next one is kept', async () => {
    const other = veloFactories.bikes.make();
    await broker().publish(entityNames.eventTopic(BIKE, 'record-created'), {
      data: { entity: BIKE, id: other.id },
    });
    await broker().drain();
    assert.equal((await historyOf(BIKE, other.id)).items.length, 0);
    const [[event, data]] = lifecycleOf(other.id) as [[HistoryEvent, EntityEventData]];
    await publish(event, data);
    assert.equal((await historyOf(BIKE, other.id)).items.length, 1);
  });
});

describe('the history of a record follows pag', () => {
  test('[history-t11] limit and offset cut the history', async () => {
    const { items, pagination } = await historyOf(BIKE, bike.id, '?limit=2&offset=1');
    testMatch.same(
      items.map((i) => i.event),
      ['record-recovered', 'record-trashed'],
    );
    testMatch.same(pagination, { limit: 2, offset: 1, total: 5 });
  });

  test('[history-t12] a limit or an offset out of range is corrected, never refused', async () => {
    const high = await historyOf(BIKE, bike.id, '?limit=500');
    testMatch.same(high.pagination, { limit: 100, offset: 0, total: 5 });
    const low = await historyOf(BIKE, bike.id, '?limit=0&offset=-5');
    testMatch.same(low.pagination, { limit: 1, offset: 0, total: 5 });
    assert.equal(low.items[0]?.event, 'record-removed');
  });

  test('[history-t13] a record without events has an empty history', async () => {
    const { items, pagination } = await historyOf(BIKE, 'bike-never-written');
    assert.equal(items.length, 0);
    testMatch.same(pagination, { limit: 20, offset: 0, total: 0 });
  });
});

describe('the filter', () => {
  /** The answer of `POST /histories/filter`. */
  const filter = (body: Json, query = ''): Promise<HttpReply> =>
    send('POST', `/histories/filter${query}`, body);

  test('[history-t14] a field or an operator the list does not take is a 400', async () => {
    const refused: Json[] = [
      { where: [{ name: 'byClient', op: 'eq', values: ['x'] }] },
      { where: [{ name: 'correlationId', op: 'starts', values: ['x'] }] },
      { where: [{ name: 'isSystem', op: 'starts', values: ['t'] }] },
      { where: [{ name: 'event', op: 'gt', values: ['record-created'] }] },
      { where: [{ name: 'event', op: 'eq', values: ['record-exploded'] }] },
      { where: [{ name: 'at', op: 'gte', values: ['yesterday'] }] },
      { where: [{ name: 'entity', op: 'eq', values: [BIKE, ORDER] }] },
      { where: [{ name: 'byUser', op: 'matches', values: ['*'] }] },
      { orderBy: [{ name: 'id', direction: 'asc' }] },
      { orderBy: [{ name: 'at', direction: 'up' }] },
    ];
    for (const body of refused) {
      const reply = await filter(body);
      assert.equal(reply.status, 400, JSON.stringify(body));
      // The answer's message is the text of BadRequestError; its params say what was refused.
      const params = (reply.body as { params?: Json }).params;
      assert.match(String(params?.['field']), /^(where|orderBy)\.0\.(name|op|values|direction)$/);
    }
  });

  test('[history-t15] filters by the event and the time, sorted as asked', async () => {
    const { items, pagination } = listOf(
      await filter({
        where: [
          { name: 'entity', op: 'eq', values: [BIKE] },
          { name: 'recordId', op: 'eq', values: [bike.id] },
          {
            name: 'event',
            op: 'in',
            values: ['record-trashed', 'record-recovered', 'record-removed'],
          },
          { name: 'at', op: 'between', values: [minute(3), '2026-11-20T09:04:59Z'] },
        ],
        orderBy: [{ name: 'at', direction: 'asc' }],
      }),
    );
    testMatch.same(
      items.map((i) => i.event),
      ['record-trashed', 'record-recovered'],
    );
    assert.equal(pagination['total'], 2);
  });

  test('[history-t16] filters by the writer: the system, a user, nobody known', async () => {
    const base = [
      { name: 'entity', op: 'starts', values: ['velo.catalog.'] },
      { name: 'recordId', op: 'eq', values: [bike.id] },
    ];
    const system = listOf(await filter({ where: [...base, { name: 'isSystem', op: 'true' }] }));
    testMatch.same(
      system.items.map((i) => i.event),
      ['record-removed'],
    );
    const nobody = listOf(await filter({ where: [...base, { name: 'byUser', op: 'null' }] }));
    testMatch.same(
      nobody.items.map((i) => i.event),
      ['record-removed'],
    );
    const defne = listOf(
      await filter({
        where: [...base, { name: 'byUser', op: 'eq', values: [DEFNE] }],
        orderBy: [{ name: 'revision', direction: 'asc' }],
      }),
    );
    testMatch.same(
      defne.items.map((i) => i.revision),
      [1, 2, 3, 4],
    );
    const notDefne = listOf(
      await filter({ where: [...base, { name: 'byUser', op: 'not-eq', values: [DEFNE] }] }),
    );
    assert.equal(notDefne.pagination['total'], 1);
  });

  test('[history-t17] the search looks in the entity, the record, the event and the user', async () => {
    const found = listOf(await filter({ query: 'YILDIRIM', where: [] }, '?limit=100'));
    assert.ok(found.items.length >= 4);
    assert.ok(found.items.every((i) => i.by.user === DEFNE));
  });
});

describe('who wrote', () => {
  test('[history-t34] keeps the kind and the source of the call, and reads the tuple of an older event', async () => {
    const order = veloFactories.orders.make();
    await publish('record-created', {
      entity: ORDER,
      id: order.id,
      revision: 1,
      at: minute(20),
      by: { user: DEFNE, client: CLIENT, kind: 'http', source: 'POST /orders' },
      isolation: { branch: order.branch },
    });
    // An event of an older @leyyo/entity, still in a topic: `[client, user?, actor?]`.
    await publish('record-updated', {
      entity: ORDER,
      id: order.id,
      revision: 2,
      at: minute(21),
      by: [CLIENT, DEFNE] as unknown as Record<string, string>,
      isolation: { branch: order.branch },
    });
    const { items } = await historyOf(ORDER, order.id);
    testMatch.same(
      items.map((i) => i.by),
      [
        { user: DEFNE, client: CLIENT },
        { user: DEFNE, client: CLIENT, kind: 'http', source: 'POST /orders' },
      ],
    );
  });
});

describe('the correlation id', () => {
  test('[history-t30] an entry answers the correlation id of its request and is found by it', async () => {
    const first = veloFactories.bikes.make();
    const second = veloFactories.bikes.make();
    const request = randomUUID();
    const other = randomUUID();
    const [[event, data]] = lifecycleOf(first.id) as [[HistoryEvent, EntityEventData]];
    await publish(event, data, request);
    const [[event2, data2]] = lifecycleOf(second.id) as [[HistoryEvent, EntityEventData]];
    await publish(event2, data2, other);
    const [entry] = (await historyOf(BIKE, first.id)).items;
    assert.equal(entry?.correlationId, request);
    const one = listOf(
      await send('POST', '/histories/filter', {
        where: [{ name: 'correlationId', op: 'eq', values: [request] }],
      }),
    );
    testMatch.same(
      one.items.map((i) => i.recordId),
      [first.id],
    );
    const both = listOf(
      await send('POST', '/histories/filter', {
        where: [{ name: 'correlationId', op: 'in', values: [request, other] }],
        orderBy: [{ name: 'at', direction: 'asc' }],
      }),
    );
    testMatch.same(both.items.map((i) => i.recordId).sort(), [first.id, second.id].sort());
    // An event without a correlation id answers none.
    const [bare] = (await historyOf(BIKE, bike.id)).items;
    assert.ok(bare !== undefined && !('correlationId' in bare));
  });
});

describe('protected values', () => {
  /** An order of a branch with its customer's email protected as entity-mono protects it. */
  const protectedOrder = async (
    branch: string,
    email: string,
  ): Promise<{ id: string; payload: string }> => {
    const order = veloFactories.orders.make();
    // A payload of @leyyo/protect, made as entity-mono makes the value of a `@Pii` field in the
    // history: the purposes `entity`, `history`, the entity and the field, then each isolation value.
    const payload = dataProtection
      .forPurpose('entity')
      .forPurpose('history')
      .forPurpose(ORDER)
      .forPurpose('email')
      .forPurpose(`branch=${branch}`)
      .protect(JSON.stringify(email));
    await publish('record-created', {
      entity: ORDER,
      id: order.id,
      revision: 1,
      at: minute(10),
      by: { client: 'velo-web-shop', actor: 'checkout' },
      isolation: { branch },
      values: { email: { after: payload, isProtected: true }, total: { after: 1499 } },
    });
    return { id: order.id, payload };
  };

  test('[history-t18] a protected value comes back as it was stored, with isProtected', async () => {
    const order = veloFactories.orders.make();
    const { id, payload } = await protectedOrder(order.branch, 'defne@velo.example');
    const [entry] = (await historyOf(ORDER, id)).items;
    testMatch.same(entry?.values, {
      email: { after: payload, isProtected: true },
      total: { after: 1499 },
    });
    testMatch.same(entry?.by, { client: 'velo-web-shop', actor: 'checkout' });
    testMatch.same(entry?.isolation, { branch: order.branch });
    // Kept byte for byte: the payload still opens with the key ring that made it.
    const protector = dataProtection
      .forPurpose('entity')
      .forPurpose('history')
      .forPurpose(ORDER)
      .forPurpose('email')
      .forPurpose(`branch=${order.branch}`);
    assert.equal(
      JSON.parse(protector.unprotect(String(entry?.values?.['email']?.after))),
      'defne@velo.example',
    );
  });

  test('[history-t48] a caller with history:read-protected gets a protected value in clear', async () => {
    const { branch } = veloFactories.orders.make();
    const { id, payload } = await protectedOrder(branch, 'arda@velo.example');
    const read = listOf(
      await send('GET', `/histories/${ORDER}/${id}`, undefined, [READ, READ_PROTECTED]),
    );
    testMatch.same(read.items[0]?.values, {
      email: { after: 'arda@velo.example', isProtected: true, isRevealed: true },
      total: { after: 1499 },
    });
    // The filter answers it so too; a caller with history:read alone gets the payload.
    const where = { where: [{ name: 'recordId', op: 'eq', values: [id] }] };
    const found = listOf(await send('POST', '/histories/filter', where, [READ, READ_PROTECTED]));
    testMatch.like(found.items[0]?.values, { email: { after: 'arda@velo.example' } });
    const plain = listOf(await send('POST', '/histories/filter', where, [READ]));
    testMatch.same(plain.items[0]?.values?.['email'], { after: payload, isProtected: true });
  });

  test('[history-t49] a payload the key ring cannot open stays as it came, and the read goes on', async () => {
    const order = veloFactories.orders.make();
    // Protected for another branch than the record's: its purposes do not match the record's.
    const stray = dataProtection
      .forPurpose('entity')
      .forPurpose('history')
      .forPurpose(ORDER)
      .forPurpose('email')
      .forPurpose('branch=elsewhere')
      .protect(JSON.stringify('cem@velo.example'));
    await publish('record-updated', {
      entity: ORDER,
      id: order.id,
      revision: 2,
      at: minute(11),
      by: { client: CLIENT, user: DEFNE },
      isolation: { branch: order.branch },
      fields: ['email'],
      values: { email: { before: stray, after: null, isProtected: true } },
    });
    const read = listOf(
      await send('GET', `/histories/${ORDER}/${order.id}`, undefined, [READ, READ_PROTECTED]),
    );
    testMatch.same(read.items[0]?.values, {
      email: { before: stray, after: null, isProtected: true },
    });
  });

  test('[history-t50] an isolation value too long for a purpose is taken as its SHA-256', async () => {
    const branch = `branch-${'x'.repeat(300)}`;
    const order = veloFactories.orders.make();
    const hash = createHash('sha256').update(branch).digest('hex');
    const payload = dataProtection
      .forPurpose('entity')
      .forPurpose('history')
      .forPurpose(ORDER)
      .forPurpose('email')
      .forPurpose(`branch#sha256=${hash}`)
      .protect(JSON.stringify('ece@velo.example'));
    await publish('record-created', {
      entity: ORDER,
      id: order.id,
      revision: 1,
      at: minute(12),
      by: { client: CLIENT, user: DEFNE },
      isolation: { branch },
      values: { email: { after: payload, isProtected: true } },
    });
    const query = `?isolation=${encodeURIComponent(JSON.stringify({ branch }))}`;
    const read = listOf(
      await send('GET', `/histories/${ORDER}/${order.id}${query}`, undefined, [
        READ,
        READ_PROTECTED,
      ]),
    );
    testMatch.same(read.items[0]?.values, {
      email: { after: 'ece@velo.example', isProtected: true, isRevealed: true },
    });
  });

  test('[history-t58] a value protected before the chain, with the one-text purpose, is still opened', async () => {
    const order = veloFactories.orders.make();
    // As entity-mono protected a history value until 2026-12-19 (entity-715).
    const payload = dataProtection
      .forPurpose(`entity.history.${ORDER}.email`)
      .forPurpose(`branch=${order.branch}`)
      .protect(JSON.stringify('nil@velo.example'));
    // A payload of the chain of a record (`entity`, `record`, ...) is of neither: it stays.
    const stray = dataProtection
      .forPurpose('entity')
      .forPurpose('record')
      .forPurpose(ORDER)
      .forPurpose('email')
      .forPurpose(`branch=${order.branch}`)
      .protect(JSON.stringify('ali@velo.example'));
    await publish('record-created', {
      entity: ORDER,
      id: order.id,
      revision: 1,
      at: minute(13),
      by: { client: CLIENT, user: DEFNE },
      isolation: { branch: order.branch },
      values: {
        email: { after: payload, isProtected: true },
        phone: { after: stray, isProtected: true },
      },
    });
    const read = listOf(
      await send('GET', `/histories/${ORDER}/${order.id}`, undefined, [READ, READ_PROTECTED]),
    );
    testMatch.same(read.items[0]?.values, {
      email: { after: 'nil@velo.example', isProtected: true, isRevealed: true },
      phone: { after: stray, isProtected: true },
    });
  });
});

describe('the permissions of the routes', () => {
  test('[history-t47] a caller without history:read is refused on both routes', async () => {
    const record = await send('GET', `/histories/${BIKE}/${bike.id}`, undefined, []);
    assert.equal(record.status, 403, JSON.stringify(record.body));
    const filter = await send('POST', '/histories/filter', {}, ['history:write', READ_PROTECTED]);
    assert.equal(filter.status, 403, JSON.stringify(filter.body));
    // glo:read stands for the read of every service.
    assert.equal(
      (await send('GET', `/histories/${BIKE}/${bike.id}`, undefined, ['glo:read'])).status,
      200,
    );
  });
});

describe('the remote', () => {
  test('[history-t19] HistoryRemote reads the history of a record through the contract', async () => {
    const remote = app().get(HistoryRemote);
    const query = Object.assign(new HistoryRecordQuery(), { entity: BIKE, recordId: bike.id });
    query.limit = 3;
    const list = await remote.record(query);
    testMatch.same(
      list.items.map((i) => i.event),
      ['record-removed', 'record-recovered', 'record-trashed'],
    );
    testMatch.same(list.pagination, { limit: 3, offset: 0, total: 5 });
  });
});

// Last: the purge deletes the older entries of every test before it.
describe('the retention purge', () => {
  test('[history-t46] the purge deletes the entries older than its time; the job keeps all at 0 days', async () => {
    const old = veloFactories.bikes.make();
    const [[event, data]] = lifecycleOf(old.id) as [[HistoryEvent, EntityEventData]];
    await publish(event, data);
    await publish('record-updated', { ...data, revision: 2, at: new Date().toISOString() });
    // HISTORY_RETENTION_DAYS is 0 here: the job runs and deletes nothing.
    const run = scheduler.trigger(HistoryRetentionScheduler);
    testMatch.like(await run.finished, { result: { deleted: 0 } });
    assert.equal((await historyOf(BIKE, old.id)).items.length, 2);
    const store = app().get(HistoryStore);
    // Only the entry of 2026-11-20 is older than a day ago; run again, it deletes nothing more.
    const dayAgo = new Date(Date.now() - 86_400_000);
    assert.ok((await store.purge(dayAgo)) >= 1);
    assert.equal(await store.purge(dayAgo), 0);
    testMatch.same(
      (await historyOf(BIKE, old.id)).items.map((i) => i.event),
      ['record-updated'],
    );
  });
});
