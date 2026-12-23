import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openFolder } from '../src/selectFolder.ts';

test('organizing offers an ad and stays open until the ad is closed', async () => {
  const calls = [];
  let close;
  const done = openFolder('a', 'b', {
    reuse: async () => null,
    organize: async () => { calls.push('organize'); return { root: 1, complete: true }; },
    advertise: () => { calls.push('ad'); return new Promise((resolve) => { close = resolve; }); },
  }).then((result) => { calls.push('finished'); return result; });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(calls, ['ad', 'organize']);
  close();
  assert.deepEqual(await done, { root: 1, complete: true, returned: false });
  assert.deepEqual(calls, ['ad', 'organize', 'finished']);
});

test('choosing a folder that is already organized offers the ad as well', async () => {
  let offered = 0;
  const result = await openFolder('a', 'b', { reuse: async () => 1, organize: async () => assert.fail(), advertise: async () => { offered++; } });
  assert.equal(offered, 1);
  assert.deepEqual(result, { root: 1, complete: true, returned: true });
});

test('both places that choose a folder offer the ad', async () => {
  for (const path of ['../src/useManagedFolderSwitch.ts', '../src/useLibraryNavigation.ts']) {
    assert.match(await readFile(new URL(path, import.meta.url), 'utf8'), /advertise: \(\) => adTrigger\('organize'\)/, path);
  }
});

test('every ad starts from the one trigger, at a listed place', async () => {
  const { adPlaces } = await import('../src/monetizationPolicy.ts');
  assert.deepEqual(Object.keys(adPlaces), ['import', 'compress', 'extract', 'organize']);
  // Which place each task uses is checked by running it, in fileActionsBehavior.
  for (const path of ['../src/useImportActions.ts', '../src/useArchiveActions.ts']) {
    assert.doesNotMatch(await readFile(new URL(path, import.meta.url), 'utf8'), /offerInterstitial/, path);
  }
});
