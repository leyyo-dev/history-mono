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

describe('the record events', () => {
  test('[history-t27] are the five lifecycle events of a record, in their order', () => {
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

describe('an entry', () => {
  test('[history-t28] says who wrote it as a system user and keeps the values with their sides', () => {
    expectTypeOf<HistoryEntry['by']>().toEqualTypeOf<SysUser>();
    expectTypeOf<HistoryValue>().toEqualTypeOf<{
      before?: unknown;
      after?: unknown;
      isProtected?: boolean;
      isRevealed?: boolean;
    }>();
  });

  test('[history-t29] the list answer is the items and their pagination', () => {
    expectTypeOf<HistoryList['items']>().toEqualTypeOf<HistoryEntry[]>();
    expectTypeOf<HistoryList['pagination']>().toHaveProperty('total');
  });
});
