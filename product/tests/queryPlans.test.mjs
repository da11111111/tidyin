// Two queries run for every folder opened or organized. What they return is fixed here, and so is
// that they look only at the folder asked for instead of the whole library.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './rootFiles') return { url: 'data:text/javascript,' + encodeURIComponent(
      ['createFolder', 'moveExclusive', 'observeFile', 'trashUptimeMs'].map((each) => `export const ${each} = () => {};`).join('\n')), shortCircuit: true };
    if (/^\.\.?\//.test(specifier) && !/\.[a-z]+$/.test(specifier)) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});
const { migrate } = await import('../src/database.ts');
const { recordDirectoryListing } = await import('../src/directoryRegistration.ts');
const { withFolderSizes, readDirectorySnapshot } = await import('../src/directorySnapshot.ts');
const { addIndexedDates } = await import('../src/libraryIndex.ts');

async function library(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const asked = [];
  const query = {
    execAsync: async (sql) => sqlite.exec(sql),
    getFirstAsync: async (sql, ...args) => sqlite.prepare(sql).get(...args),
    getAllAsync: async (sql, ...args) => { asked.push([sql, args]); return sqlite.prepare(sql).all(...args); },
    runAsync: async (sql, ...args) => sqlite.prepare(sql).run(...args),
  };
  const db = { ...query, async withExclusiveTransactionAsync(work) {
    sqlite.exec('BEGIN EXCLUSIVE;');
    try { await work(query); sqlite.exec('COMMIT;'); }
    catch (error) { sqlite.exec('ROLLBACK;'); throw error; }
  } };
  await migrate(db);
  let number = 0;
  const folder = (name) => ({ name, kind: 'folder', stableIdentity: 'folder:1:' + ++number + ':1:1' });
  const file = (name) => ({ name, kind: 'photo', stableIdentity: 'file:1:' + ++number + ':1:1:1:1', sizeBytes: 3 });
  const record = async (path, entries) => assert.equal(await recordDirectoryListing(db, { rootId: 'root', label: 'R', entries }, path), true);
  await record([], [folder('a'), folder('b'), file('top')]);
  await record(['a'], [folder('c'), file('one')]);
  await record(['a', 'c'], [file('two'), file('three')]);
  await record(['b'], []);
  const listing = async (path) => (await readDirectorySnapshot(db, 'root', path)).listing;
  const plans = () => asked.splice(0).map(([sql, args]) => sqlite.prepare('EXPLAIN QUERY PLAN ' + sql).all(...args).map((row) => row.detail).join(' | '));
  return { db, asked, listing, plans };
}

test('saved dates are added to the files of the folder asked for, and to no others', async (t) => {
  const p = await library(t);
  const dated = async (path, names) => (await addIndexedDates(p.db,
    { status: 'complete', rootId: 'root', label: 'R', entries: names.map((name) => ({ name, kind: 'photo' })) }, path))
    .entries.map((entry) => entry.addedAt !== null);
  assert.deepEqual(await dated([], ['top', 'a', 'one']), [true, true, false]);
  assert.deepEqual(await dated(['a', 'c'], ['two', 'three', 'top']), [true, true, false]);
  assert.deepEqual(await dated(['missing'], ['top', 'a']), [false, false]);
  p.asked.splice(0);
  await dated(['a'], ['one']);
  assert.match(p.plans()[0], /items_parent \(root_id=\? AND parent_id=\?/);
});

test('folder sizes add up everything below, looking only under the folder shown', async (t) => {
  const p = await library(t);
  const sizes = async (path) => (await withFolderSizes(p.db, await p.listing(path), path)).entries
    .filter((entry) => entry.kind === 'folder').map((entry) => [entry.name, entry.folderSizeBytes]).sort();
  assert.deepEqual(await sizes([]), [['a', 9], ['b', 0]]);
  assert.deepEqual(await sizes(['a']), [['c', 6]]);
  p.asked.splice(0);
  await withFolderSizes(p.db, { status: 'complete', rootId: 'root', entries: [{ name: 'c', kind: 'folder' }] }, ['a']);
  assert.doesNotMatch(p.plans()[0], /items_kind/);
});
