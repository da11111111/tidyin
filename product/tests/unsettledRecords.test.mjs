import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

// Only the device is replaced: a flat folder of names and identities.
const native = ['observeFile', 'createFolder', 'moveExclusive', 'trashUptimeMs', 'readDirectory', 'appTrashAvailable', 'isNetworkRoot',
  'verifyTrashContents', 'purgeTrash', 'activeRootId', 'keepsNoTrash',
  'readDirectoryChanges', 'discardStagedImport', 'stageImport', 'stageZip', 'stageZipExtraction',
  'stageRarExtraction', 'pickImport', 'releaseImport'];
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
const { checkInterruptedMoves, moveIndexedFiles } = await import('../src/libraryIndex.ts');
const { reconcileImports } = await import('../src/importFiles.ts');
const { startFileImport, recordCheckedImport } = await import('../src/importJournal.ts');
const { recordMovePlan } = await import('../src/operationJournal.ts');
const { hasPendingRecovery } = await import('../src/pendingRecovery.ts');
const { reconcileTrashRestores } = await import('../src/trashRestore.ts');
const { migrate } = await import('../src/database.ts');
const { moveToOwnedTrash, verifiedTrashOwner } = await import('../src/archiveDisposal.ts');
const { listTrash, trashBytes } = await import('../src/trash.ts');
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


const staged = () => '1:50:7:1:0:1:0';

/** A move of a.mp4 that stopped after it was started. */
async function interrupted(t) {
  const made = await fixture(t);
  const { db, files } = made;
  const itemId = (await db.getFirstAsync("SELECT id FROM items WHERE relative_path = 'a.mp4'")).id;
  await recordMovePlan(db, { id: 'op', rootId: 'r', now: 1,
    items: [{ id: 'task', itemId, source: 'a.mp4', destination: 'moved.mp4', fingerprint: files.get('a.mp4') }] });
  await db.runAsync("UPDATE operation_items SET state = 'running' WHERE id = 'task'");
  const state = async () => (await db.getFirstAsync("SELECT state FROM operation_items WHERE id = 'task'")).state;
  return { ...made, state };
}

function selection(files, name) {
  return [{ rootId: 'r', path: [], name, kind: 'video', expectedIdentity: files.get(name) }];
}

test('a move that had finished is recorded as done', async (t) => {
  const { db, files, state } = await interrupted(t);
  files.set('moved.mp4', files.get('a.mp4')); files.delete('a.mp4');
  assert.equal(await checkInterruptedMoves(db, 'r'), true);
  assert.equal(await state(), 'committed');
});

test('a move that never happened is cancelled', async (t) => {
  const { db, state } = await interrupted(t);
  assert.equal(await checkInterruptedMoves(db, 'r'), true);
  assert.equal(await state(), 'cancelled');
});

test('a move whose file is gone from both places is closed', async (t) => {
  const { db, files, state } = await interrupted(t);
  files.delete('a.mp4');
  assert.equal(await checkInterruptedMoves(db, 'r'), true);
  assert.equal(await state(), 'cancelled');
  assert.equal(await hasPendingRecovery(db, 'r'), false);
});

test('a move that cannot be judged holds back only its own file', async (t) => {
  const { db, files, state } = await interrupted(t);
  files.set('moved.mp4', '9:9:9:9:9:9:9'); files.delete('a.mp4');
  assert.equal(await checkInterruptedMoves(db, 'r'), true);
  assert.equal(await state(), 'needs_recovery');
  assert.equal(await hasPendingRecovery(db, 'r', { background: true }), false);
  assert.equal((await moveIndexedFiles(db, selection(files, 'b.mp4'), [], 'renamed.mp4')).committed, 1);
  files.set('a.mp4', '1:10:5:100:0:100:0');
  await assert.rejects(moveIndexedFiles(db, selection(files, 'a.mp4'), [], 'other.mp4'));
  assert.equal(files.has('a.mp4'), true);
});

test('a move is left open while the share cannot be asked', async (t) => {
  const { db, state } = await interrupted(t);
  globalThis.device.observeFile = async () => ({ state: 'unknown' });
  await checkInterruptedMoves(db, 'r');
  assert.equal(await state(), 'needs_recovery');
});

for (const [when, destination] of [['nothing is left', null], ['the name holds something else', '9:9:9:9:9:9:9']]) {
  test('an import is closed when its staged copy is gone and ' + when, async (t) => {
    const { db, files } = await fixture(t);
    const task = await startFileImport(db, 'r', [], 'new.mp4', 'token', 'import');
    await recordCheckedImport(db, task.item, staged());
    await db.runAsync("UPDATE operation_items SET state = 'needs_recovery' WHERE id = ?", task.item);
    if (destination) files.set('new.mp4', destination);
    await reconcileImports(db, 'r');
    assert.equal((await db.getFirstAsync('SELECT state FROM operation_items WHERE id = ?', task.item)).state, 'failed');
    assert.equal(files.get('new.mp4'), destination ?? undefined);
  });
}

test('a restore whose file is gone from both places is closed', async (t) => {
  const { db, files, remove } = await fixture(t);
  await remove('a.mp4');
  const trashed = await db.getFirstAsync('SELECT * FROM trash');
  await db.runAsync("UPDATE trash SET state = 'restoring'");
  await db.runAsync("INSERT INTO operations (id, root_id, kind, state, created_at, updated_at) VALUES ('back', 'r', 'trash_restore', 'running', 1, 1)");
  await db.runAsync(`INSERT INTO operation_items (id, operation_id, "order", item_id, source_locator, destination_locator,
    temporary_locator, expected_fingerprint, state) VALUES ('step', 'back', 1, ?, ?, 'a.mp4', ?, ?, 'needs_recovery')`,
  trashed.item_id, trashed.trash_locator, trashed.id, trashed.fingerprint);
  files.delete(trashed.trash_locator);
  await reconcileTrashRestores(db, 'r');
  assert.equal(await db.getFirstAsync('SELECT id FROM trash'), undefined);
  assert.equal(await hasPendingRecovery(db, 'r'), false);
});
