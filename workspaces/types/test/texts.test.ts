import { describe, test } from 'vitest';
import { testMatch } from '@leyyo/core/testing';
import { HistoryEventItems } from '@leyyo/history-types';
import en from '../src/assets/i18n/en.json' with { type: 'json' };

// Every exported literal value has an en text (the leyyo `txt` rule).
const texts = en as Record<string, Record<string, string> | undefined>;

describe('[2.1] en texts', () => {
  test('[2.1.1] every value of HistoryEvent has a text', () => {
    testMatch.same(
      Object.keys(texts['leyyo.history.HistoryEvent'] ?? {}).sort(),
      [...HistoryEventItems].sort(),
    );
  });
});
