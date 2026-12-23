import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('while the last folder is being reopened, no folder choice is offered and a short wait shows nothing', async () => {
  const screen = await readFile(new URL('../app/index.tsx', import.meta.url), 'utf8');
  assert.match(screen, /\{listing\.status !== 'complete' && !loading && <Button title=\{text\.chooseFolder\}/);
  assert.match(screen, /\{loading && listing\.status !== 'complete' \? <DelayedSpinner \/>/);
});
