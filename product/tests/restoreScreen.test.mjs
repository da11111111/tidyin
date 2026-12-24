import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('while the last folder is being reopened, no folder choice is offered and a short wait shows nothing', async () => {
  const screen = await readFile(new URL('../app/index.tsx', import.meta.url), 'utf8');
  // A folder that was lost can be chosen again; neither control is offered while it is loading.
  assert.match(screen, /\{listing\.status !== 'complete' && listing\.status !== 'unselected' && !loading && <Button title=\{text\.chooseFolder\}/);
  assert.match(screen, /\{loading && listing\.status !== 'complete' \? <DelayedSpinner \/>/);
});

test('with no folder chosen yet, one button leads to the folder screen', async () => {
  const screen = await readFile(new URL('../app/index.tsx', import.meta.url), 'utf8');
  assert.match(screen, /\) : listing\.status === 'unselected' \? \(/);
  assert.match(screen, /title="Let's tidyin" testID="library\.start"\s+onPress=\{traceLibraryButton\('buttonChooseFolder', \(\) => router\.push\('\/folders'\)\)\}/);
});
