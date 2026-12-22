import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// A native-driven opacity replaced by a plain number left the button invisible two folders down.
test('the back button keeps an animated opacity at every depth', async () => {
  const source = await readFile(new URL('../src/DirectoryTitle.tsx', import.meta.url), 'utf8');
  assert.match(source, /opacity: fade\(hasBack && other\?\.back !== false \? \[1, 1, 1\] : hasBack \? \[0, 1, 0\] : \[1, 0, 1\]\) \}/);
  assert.doesNotMatch(source, /opacity: [^}]*\? 1 :/);
});
