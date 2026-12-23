import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { recordDirectoryListing } from '../src/directoryRegistration.ts';
import { descendantMedia } from '../src/descendantMedia.ts';
import { searchLibrary } from '../src/searchLibrary.ts';

const entry = (name, kind) => ({ name, kind, stableIdentity: name });
const listing = (entries, partial = false) => ({ status: 'complete', rootId: 'root', label: 'root', entries, partial });
const order = { field: 'name', descending: false, foldersFirst: false };

test('partial listings never start an index transaction, even with valid visible entries', async () => {
  const db = { withExclusiveTransactionAsync: () => assert.fail('partial listing must not change the index') };
  assert.equal(await recordDirectoryListing(db, listing([entry('photo.jpg', 'photo')], true), []), false);
  assert.equal(await recordDirectoryListing(db, listing([], true), []), false);
});

test('search and descendant scans expose available entries while reporting partial results', async () => {
  const read = async (path) => path.at(-1) === 'child'
    ? listing([entry('found2.jpg', 'photo')])
    : listing([entry('found.jpg', 'photo'), entry('child', 'folder')], true);
  const signal = new AbortController().signal;
  const search = await searchLibrary(read, 'root', 'found', signal);
  assert.equal(search.partial, true);
  assert.deepEqual(search.matches.map((item) => item.name).sort(), ['found.jpg', 'found2.jpg']);
  const batches = [];
  for await (const batch of descendantMedia(read, { rootId: 'root', path: ['parent'] }, order, signal)) batches.push(batch);
  assert.ok(batches.some((batch) => batch.partial));
  assert.deepEqual(batches.flatMap((batch) => batch.entries.map((item) => item.name)).sort(), ['found.jpg', 'found2.jpg']);
});

test('complete empty listings remain distinct from partial listings', async () => {
  const result = await searchLibrary(async () => listing([]), 'root', 'x', new AbortController().signal);
  assert.deepEqual(result, { matches: [], partial: false });
});

test('direct index and trash restoration guard partial listings before mutation', () => {
  const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  assert.match(source('../src/libraryIndex.ts'), /if \(listing\.partial\) return false;\s*return recordDirectoryListing/);
  assert.match(source('../src/trashRestore.ts'), /if \(listing\.partial\) return 'blocked';[\s\S]*?planRestoreName/);
  assert.match(source('../src/libraryRefresh.ts'), /if \(listing\.status === 'complete' && listing\.partial\)[\s\S]*?return await preparePartial/);
  assert.match(source('../src/libraryRefresh.ts'), /return \{ listing, indexed: false, recoveryPending, cached, partialOperable \}/);
  assert.match(source('../src/useLibraryStatus.ts'), /listing\.partial &&[\s\S]*?text\.folderPartial[\s\S]*?onPress: traceLibraryButton\('buttonRetry', \(\) => \{ void load\(path, false, true\)/);
});
