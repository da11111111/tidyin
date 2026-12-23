import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

// When a list may say it has nothing: not after a failed load, not while it is still being filled.
test('each list shows its empty state only when it really has nothing', async () => {
  assert.match(await read('../app/favorites.tsx'), /ListEmptyComponent=\{error \? undefined : </);
  assert.match(await read('../app/history.tsx'), /ListEmptyComponent=\{</);
  assert.match(await read('../app/trash.tsx'), /ListEmptyComponent=\{</);
  assert.match(await read('../app/index.tsx'), /ListEmptyComponent=\{expanding \|\| listing\.partial \? undefined : opening \? <DelayedSpinner \/> : </);
});
