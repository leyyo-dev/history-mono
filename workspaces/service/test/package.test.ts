import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The package.json of the service. */
const pkg = JSON.parse(
  readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'),
) as { main?: string; exports?: Record<string, Record<string, string>> };

describe('the package', () => {
  test('[history-t32] @leyyo/history-service is imported by its name: the source in the repository, dist/ when built', async () => {
    const entry = pkg.exports?.['.'];
    assert.ok(entry !== undefined);
    // The source behind the repository's condition, the build output of tsconfig.build.json
    // (rootDir src, outDir dist) otherwise.
    assert.equal(entry['@leyyo/history-mono'], './src/index.ts');
    assert.ok(
      existsSync(fileURLToPath(new URL(`../${entry['@leyyo/history-mono']}`, import.meta.url))),
    );
    assert.equal(entry['types'], './dist/index.d.ts');
    assert.equal(entry['default'], './dist/index.js');
    assert.equal(pkg.main, './dist/index.js');
    const byName = await import('@leyyo/history-service');
    const bySource = await import('../src/index.ts');
    assert.equal(byName.HistoryStore, bySource.HistoryStore);
  });
});
