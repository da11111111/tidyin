import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

// Only the device is replaced: a flat folder of names and identities.
const native = ['observeFile', 'createFolder', 'moveExclusive', 'trashUptimeMs', 'readDirectory', 'appTrashAvailable', 'isNetworkRoot',
  'verifyTrashContents', 'purgeTrash', 'activeRootId', 'keepsNoTrash'];
registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\/rootFiles(\.ts)?$/.test(specifier)) return { shortCircuit: true, url: 'data:text/javascript,'
      + encodeURIComponent(native.map((name) => `export const ${name} = (...args) => globalThis.device.${name}(...args);`).join('\n')) };
    if (/^\.\/diagnostics(\.ts)?$/.test(specifier)) return { shortCircuit: true, url: 'data:text/javascript,'
      + encodeURIComponent('export const reportDiagnostic = (a, b) => globalThis.device.log.push(b);\nexport const reportException = () => {};\nexport const measurePerformance = (a, run) => run();') };
    if (/^\.\.?\//.test(specifier) && !/\.[a-z]+$/.test(specifier)) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});
const { migrate } = await import('../src/database.ts');
const { moveToOwnedTrash, verifiedTrashOwner } = await import('../src/archiveDisposal.ts');
const { listTrash, trashBytes, purgeTrashEntry, restoreTrash } = await import('../src/trash.ts');
const { recordDirectoryListing } = await import('../src/directoryRegistration.ts');

async function fixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const query = {
    execAsync: async (sql) => sqlite.exec(sql),
    getFirstAsync: async (sql, ...p) => sqlite.prepare(sql).get(...p),
    getAllAsync: async (sql, ...p) => sqlite.prepare(sql).all(...p),
    runAsync: async (sql, ...p) => sqlite.prepare(sql).run(...p),
  };
  const db = { ...query, async withExclusiveTransactionAsync(work) {
    sqlite.exec('BEGIN EXCLUSIVE;');
    try { await work(query); sqlite.exec('COMMIT;'); } catch (error) { sqlite.exec('ROLLBACK;'); throw error; }
  } };
  await migrate(db);
  const files = new Map();
  let folders = 0;
  globalThis.device = {
    files, log: [],
    observeFile: async (root, path) => files.has(path) ? { state: 'present', fingerprint: files.get(path) } : { state: 'absent' },
    createFolder: async (root, path) => { folders++; files.set(path, `folder:1:${folders}:${folders}:0`); },
    moveExclusive: async (root, { source, destination }) => {
      files.set(destination, files.get(source)); files.delete(source);
      return 'moved';
    },
    trashUptimeMs: () => 0,
    readDirectory: async () => ({ status: 'incomplete' }),
    // An installed build from before the app trash, unless a test says otherwise.
    appTrashAvailable: () => false,
    isNetworkRoot: async () => false,
    keepsNoTrash: async (root) => globalThis.device.isNetworkRoot(root),
  };
  const names = ['a.mp4', 'b.mp4', 'c.mp4'];
  const identity = (index) => `1:${index + 10}:5:100:0:100:0`;
  names.forEach((name, index) => files.set(name, identity(index)));
  await recordDirectoryListing(db, { rootId: 'r', label: 'r',
    entries: names.map((name, index) => ({ name, kind: 'video', stableIdentity: identity(index), sizeBytes: 100 * (index + 1) })) }, []);
  const remove = (name, permanent) => {
    const row = sqlite.prepare("SELECT id FROM items WHERE relative_path = ? AND state = 'active'").get(name);
    const fingerprint = files.get(name);
    return moveToOwnedTrash(db, 'r', [{ id: row.id, source: { path: name, fingerprint },
      selection: { name, kind: 'video', path: [], rootId: 'r', expectedIdentity: fingerprint } }], 'trash', permanent);
  };
  const trashFolder = () => [...files.keys()].filter((path) => /^\.tidyin-trash-[a-f0-9]{32}$/.test(path));
  const located = () => sqlite.prepare('SELECT trash_locator AS l FROM trash ORDER BY rowid').all().map((row) => row.l);
  return { db, files, remove, trashFolder, located };
}

test('deleting moves the file into the app trash folder', async (t) => {
  const { files, remove, trashFolder } = await fixture(t);
  assert.equal(await remove('a.mp4'), 'committed');
  assert.equal(files.has('a.mp4'), false);
  assert.equal(trashFolder().length, 1);
});

test('another folder in the trash folder’s place is left alone', async (t) => {
  const { files, remove, trashFolder } = await fixture(t);
  await remove('a.mp4');
  files.set(trashFolder()[0], 'folder:1:99:99:0');
  assert.equal(await remove('b.mp4'), 'blocked');
  assert.equal(files.has('b.mp4'), true);
});

test('a trash folder that no longer exists is made again', async (t) => {
  const { files, remove, trashFolder } = await fixture(t);
  await remove('a.mp4');
  for (const path of [...files.keys()]) if (path.startsWith('.tidyin-trash-')) files.delete(path);
  assert.equal(await remove('b.mp4'), 'committed');
  assert.equal(files.has('b.mp4'), false);
  assert.equal(trashFolder().length, 1);
});

const appFolder = /^\.tidyin-apptrash-[a-f0-9]{32}\//;
const rootFolder = /^\.tidyin-trash-[a-f0-9]{32}\//;

test('on the iPhone a delete goes to the app’s own trash', async (t) => {
  const { db, remove, located } = await fixture(t);
  globalThis.device.appTrashAvailable = () => true;
  assert.equal(await remove('a.mp4'), 'committed');
  assert.match(located()[0], appFolder);
  assert.ok(await verifiedTrashOwner(db, 'r', located()[0]));
});

test('a share, and a delete for good, stay inside the selected folder', async (t) => {
  const { remove, located } = await fixture(t);
  globalThis.device.appTrashAvailable = () => true;
  assert.equal(await remove('a.mp4', true), 'committed');
  globalThis.device.isNetworkRoot = async () => true;
  assert.equal(await remove('b.mp4'), 'committed');
  assert.match(located()[0], rootFolder);
  assert.match(located()[1], rootFolder);
});

test('what was trashed inside the selected folder can still be handled afterwards', async (t) => {
  const { db, remove, located } = await fixture(t);
  await remove('a.mp4');
  globalThis.device.appTrashAvailable = () => true;
  await remove('b.mp4');
  assert.match(located()[0], rootFolder);
  assert.match(located()[1], appFolder);
  for (const locator of located()) assert.ok(await verifiedTrashOwner(db, 'r', locator));
});

test('an entry the app cannot move into its trash stays where it was', async (t) => {
  const { files, remove } = await fixture(t);
  globalThis.device.appTrashAvailable = () => true;
  globalThis.device.moveExclusive = async () => { throw new Error('another volume'); };
  assert.equal(await remove('a.mp4'), 'blocked');
  assert.equal(files.has('a.mp4'), true);
});

test('the trash knows what each entry and all of them take up', async (t) => {
  const { db, remove } = await fixture(t);
  await remove('a.mp4');
  await remove('b.mp4');
  assert.deepEqual((await listTrash(db, 'r')).map((entry) => entry.size_bytes).sort(), [100, 200]);
  assert.equal(await trashBytes(db, 'r'), 300);
});

test('the app’s own trash is listed and can be emptied with another folder selected', async (t) => {
  const { db, remove } = await fixture(t);
  globalThis.device.appTrashAvailable = () => true;
  await remove('a.mp4');
  await remove('b.mp4', true);
  const elsewhere = await listTrash(db, 'other');
  assert.deepEqual(elsewhere.map((entry) => [entry.name, entry.root_id]), [['a.mp4', 'r']]);
  assert.equal(await restoreTrash(db, 'other', elsewhere[0]), 'blocked');
  globalThis.device.purgeTrash = async (scope) => { assert.equal(scope, 'other'); return 'removed'; };
  assert.equal(await purgeTrashEntry(db, 'r', elsewhere[0].id, true, 'other'), true);
  assert.equal((await listTrash(db, 'other')).length, 0);
});
