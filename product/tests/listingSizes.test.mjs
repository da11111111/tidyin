// Runs the real refresh on a real index. Only the modules that touch the device are replaced.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const stubs = {
  './rootFiles': ['activeRootId', 'isNetworkRoot', 'observeFile', 'readDirectoryChanges', 'createFolder', 'moveExclusive',
    'trashUptimeMs', 'purgeTrash', 'moveToTrash', 'validateDirectory', 'readDirectory', 'readTextFile'],
  './archiveDisposal': ['readPublicDirectory', 'publicListing'],
  './importFiles': ['reconcileImports'],
  './trash': ['reconcileTrashRestores'],
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier in stubs) {
      const source = stubs[specifier].map((each) => `export const ${each} = (...args) => globalThis.device.${each}(...args);`).join('\n');
      return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true };
    }
    if (/^\.\.?\//.test(specifier) && !/\.[a-z]+$/.test(specifier)) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});
const { migrate } = await import('../src/database.ts');
const { recordDirectoryListing } = await import('../src/directoryRegistration.ts');
const { readAndIndex } = await import('../src/libraryRefresh.ts');

async function library(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  let sizings = 0;
  const query = {
    execAsync: async (sql) => sqlite.exec(sql),
    getFirstAsync: async (sql, ...args) => sqlite.prepare(sql).get(...args),
    getAllAsync: async (sql, ...args) => { if (sql.includes('tree(name, id, size)')) sizings++; return sqlite.prepare(sql).all(...args); },
    runAsync: async (sql, ...args) => sqlite.prepare(sql).run(...args),
  };
  const db = { ...query, async withExclusiveTransactionAsync(work) {
    sqlite.exec('BEGIN EXCLUSIVE;');
    try { await work(query); sqlite.exec('COMMIT;'); }
    catch (error) { sqlite.exec('ROLLBACK;'); throw error; }
  } };
  await migrate(db);
  const folder = { name: 'a', kind: 'folder', stableIdentity: 'folder:1:1:1:1' };
  const file = { name: 'v', kind: 'video', stableIdentity: 'file:1:2:1:1:1:1', sizeBytes: 10 };
  const record = async (path, entries) => assert.equal(
    await recordDirectoryListing(db, { rootId: 'root', label: 'R', entries }, path), true);
  await record([], [folder]);
  await record(['a'], [file]);
  let onDevice = [folder];
  globalThis.device = {
    activeRootId: async () => 'root', isNetworkRoot: async () => false, observeFile: async () => ({ state: 'absent' }),
    readPublicDirectory: async () => ({ status: 'complete', rootId: 'root', label: 'R', entries: onDevice }),
    publicListing: async (_db, listing) => listing, reconcileImports: async () => {}, reconcileTrashRestores: async () => true,
  };
  return { db, sizings: () => sizings, show: (entries) => { onDevice = entries; } };
}
const sizes = (result) => result.listing.entries.map((entry) => [entry.name, entry.folderSizeBytes]);

test('a saved list carries the folder sizes in its first frame and in its result', async (t) => {
  const { db, sizings } = await library(t);
  let first;
  const result = await readAndIndex(db, [], undefined, { useCache: true, onListing: (listing) => { first = listing; } });
  assert.equal(result.cached, true);
  assert.deepEqual(sizes({ listing: first }), [['a', 10]]);
  assert.deepEqual(sizes(result), [['a', 10]]);
  assert.equal(sizings(), 1);
});

test('a list read from the device carries the sizes known after it was saved', async (t) => {
  const { db, show } = await library(t);
  show([{ name: 'a', kind: 'folder', stableIdentity: 'folder:1:1:1:1' }, { name: 'b', kind: 'folder', stableIdentity: 'folder:1:3:1:1' }]);
  const result = await readAndIndex(db, [], undefined, { onListing: () => {} });
  assert.equal(result.cached, false);
  assert.deepEqual(sizes(result), [['a', 10], ['b', 0]]);
});
