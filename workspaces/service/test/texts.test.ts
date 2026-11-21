import { describe, test } from 'vitest';
import { testMatch } from '@leyyo/core/testing';
import { HistoryBrokerDriverItems } from '../src/history-broker-driver.ts';
import en from '../src/assets/i18n/en.json' with { type: 'json' };

// Every literal value has an en text (the leyyo `txt` rule); the service has no error classes.
const texts = en as Record<string, Record<string, string> | undefined>;

describe('[3.1] en texts', () => {
  test('[3.1.1] every value of HistoryBrokerDriver has a text', () => {
    testMatch.same(
      Object.keys(texts['leyyo.history.service.HistoryBrokerDriver'] ?? {}).sort(),
      [...HistoryBrokerDriverItems].sort(),
    );
  });
});
