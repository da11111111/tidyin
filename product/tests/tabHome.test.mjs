import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('tapping the library tab while in a folder goes to the top folder', async () => {
  const screen = await readFile(new URL('../app/index.tsx', import.meta.url), 'utf8');
  const listener = screen.slice(screen.indexOf("addListener('tabPress'"));
  // From another tab the folder left behind stays as it was.
  assert.match(listener.slice(0, 400), /if \(!navigation\.isFocused\(\) \|\| !path\.length \|\| inFlight\.current\) return;/);
  assert.match(listener.slice(0, 600), /void load\(\[\]\);/);
});
