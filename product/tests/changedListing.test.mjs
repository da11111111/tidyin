import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { readChangedListing } from '../src/changedListing.ts';

const saved = { status: 'complete', rootId: 'r', label: 'l', entries: [
  { name: 'a.jpg', kind: 'photo', stableIdentity: '1', sizeBytes: 10, modifiedAt: null, displayName: null, addedAt: 5 },
  { name: 'gone.jpg', kind: 'photo', stableIdentity: '2', sizeBytes: 10, addedAt: 5 },
  { name: 'unknown.jpg', kind: 'photo', stableIdentity: null, addedAt: 5 },
] };
const added = { name: 'new.jpg', kind: 'photo', stableIdentity: '3', sizeBytes: 7 };

function run(changed, snapshot = saved) {
  const asked = [];
  return { asked, listing: readChangedListing({
    snapshot: async () => snapshot,
    readChanges: async (known) => { asked.push(known); return changed; },
    readAll: async () => 'all',
    visible: async (listing) => listing,
  }) };
}

test('only new names are described; the rest come from the saved listing', async () => {
  const { asked, listing } = run({ status: 'complete', rootId: 'r', label: 'l', entries: [added], kept: ['a.jpg'] });
  assert.deepEqual(await listing, { status: 'complete', rootId: 'r', label: 'l', entries: [
    { name: 'a.jpg', kind: 'photo', stableIdentity: '1', sizeBytes: 10 }, added,
  ] });
  // A saved row with no identity is asked about again.
  assert.deepEqual(asked, [['a.jpg', 'gone.jpg']]);
});

test('anything unexpected reads the whole folder', async () => {
  const good = { status: 'complete', rootId: 'r', label: 'l', entries: [], kept: [] };
  assert.equal(await run(good, null).listing, 'all');
  for (const changed of [undefined, { status: 'incomplete' }, { ...good, partial: true },
    { ...good, rootId: 'other' }, { ...good, kept: undefined }]) {
    assert.equal(await run(changed).listing, 'all');
  }
});

test('only pulling to refresh reads changes, and the app skips known names before asking about them', async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
  const [navigation, swift] = await Promise.all([read('../src/useLibraryNavigation.ts'),
    read('../modules/tidyin-files/ios/FolderBookmark.swift')]);
  assert.match(navigation, /changesOnly: force && !selecting && !initialListing,/);
  const loop = swift.slice(swift.indexOf('for (index, child) in children.enumerated()'));
  assert.ok(loop.indexOf('known.contains(') < loop.indexOf('try childType('));
  assert.match(swift, /if known != nil \{ result\["kept"\] = collected\.kept \}/);
});
