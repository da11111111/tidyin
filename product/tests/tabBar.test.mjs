import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('the tab bar has the screen background and no line above it', async () => {
  const layout = await readFile(new URL('../app/_layout.tsx', import.meta.url), 'utf8');
  assert.match(layout, /tabBarStyle: \{ backgroundColor: colors\.background, borderTopWidth: 0 \}/);
});
