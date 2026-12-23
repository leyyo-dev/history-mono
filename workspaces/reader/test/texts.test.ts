import { describe, test } from 'vitest';
import { testMatch } from '@leyyo/core/testing';
import { HistoryRevealModeItems } from '@leyyo/history-reader';
import en from '../src/assets/i18n/en.json' with { type: 'json' };

// Every exported literal value has an en text (the leyyo `txt` rule); the package has no error
// classes.
const texts = en as Record<string, Record<string, string> | undefined>;

describe('en texts', () => {
  test('[history-t87] every value of HistoryRevealMode has a text', () => {
    testMatch.same(
      Object.keys(texts['leyyo.history.reader.HistoryRevealMode'] ?? {}).sort(),
      [...HistoryRevealModeItems].sort(),
    );
  });
});
