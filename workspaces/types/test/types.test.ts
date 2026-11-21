import { describe, expectTypeOf, test } from 'vitest';
import { testMatch } from '@leyyo/core/testing';
import type { SysUser } from '@leyyo/entity-types';
import {
  HistoryEventItems,
  type HistoryEntry,
  type HistoryEvent,
  type HistoryList,
  type HistoryValue,
} from '@leyyo/history-types';

describe('[1.1] the record events', () => {
  test('[1.1.1] are the five lifecycle events of a record, in their order', () => {
    testMatch.same(HistoryEventItems, [
      'record-created',
      'record-updated',
      'record-trashed',
      'record-recovered',
      'record-removed',
    ]);
    expectTypeOf<HistoryEvent>().toEqualTypeOf<(typeof HistoryEventItems)[number]>();
  });
});

describe('[1.2] an entry', () => {
  test('[1.2.1] says who wrote it as a system user and keeps the values with their sides', () => {
    expectTypeOf<HistoryEntry['by']>().toEqualTypeOf<SysUser>();
    expectTypeOf<HistoryValue>().toEqualTypeOf<{
      before?: unknown;
      after?: unknown;
      isProtected?: boolean;
    }>();
  });

  test('[1.2.2] the list answer is the items and their pagination', () => {
    expectTypeOf<HistoryList['items']>().toEqualTypeOf<HistoryEntry[]>();
    expectTypeOf<HistoryList['pagination']>().toHaveProperty('total');
  });
});
