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
      + encodeURIComponent('export const reportDiagnostic = (a, b) => globalThis.device.log.push(b);\nexport const reportException = (a, b, e) => globalThis.device.log.push(b + ": " + e.message);\nexport const measurePerformance = (a, run) => run();') };
    if (/^\.\.?\//.test(specifier) && !/\.[a-z]+$/.test(specifier)) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});
const { createZipFile, extractZipFile } = await import('../src/importFiles.ts');
const { migrate } = await import('../src/database.ts');
const { recordDirectoryListing } = await import('../src/directoryRegistration.ts');

async function device(t, taken) {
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
  await recordDirectoryListing(db, { rootId: 'root', label: 'root',
    entries: [], status: 'complete' }, [], true);
  const files = new Map(taken.map((name) => [name, 'folder:1:1:1:0']));
  const verified = async (path) => {
    files.set(path, 'folder:1:2:2:0');
    return { status: 'verified', fingerprint: 'folder:1:2:2:0', bytes: 1, sha256: 'a'.repeat(64) };
  };
  globalThis.device = {
    log: [],
    observeFile: async (root, path) => files.has(path) ? { state: 'present', fingerprint: files.get(path) } : { state: 'absent' },
    moveExclusive: async (root, { source, destination }) => { files.set(destination, files.get(source)); files.delete(source); return 'moved'; },
    stageZip: async (root, staged) => verified(staged),
    stageZipExtraction: async (root, source, identity, staged) => verified(staged),
    discardStagedImport: async () => true,
  };
  return { db, files };
}
const signal = new AbortController().signal;

test('an extraction whose folder name is already on disk is published under a numbered name', async (t) => {
  const { db, files } = await device(t, ['a']);
  assert.equal(await extractZipFile(db, 'root', [], 'a', 'a.zip', 'id', signal, false), 'committed', globalThis.device.log.join(' | '));
  assert.equal(files.get('a'), 'folder:1:1:1:0');
  assert.equal(files.get('a 2'), 'folder:1:2:2:0');
});

test('compression to a name already on disk is still skipped and writes nothing', async (t) => {
  const { db, files } = await device(t, ['a.zip']);
  assert.equal(await createZipFile(db, 'root', [], 'a.zip', [], signal), 'skipped');
  assert.deepEqual([...files.keys()], ['a.zip']);
});
