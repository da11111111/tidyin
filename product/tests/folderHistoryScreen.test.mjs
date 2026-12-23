import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const screen = () => readFile(new URL('../app/folders.tsx', import.meta.url), 'utf8');

// A past folder can be opened and can be removed from the history.
test('a past folder opens on press and is removed by swiping', async () => {
  const source = await screen();
  assert.match(source, /others\.map\(\(entry\) => <SwipeToDelete key=\{entry\.id\} label=\{text\.delete\} onDelete=\{\(\) => remove\(entry\)\}>/);
  assert.match(source, /onPress=\{\(\) => \{ void open\(entry\); \}\}/);
  assert.match(source, /const others = recent\.filter\(\(entry\) => !entry\.active\);/);
});
