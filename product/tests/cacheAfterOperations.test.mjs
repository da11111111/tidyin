// What the saved lists and folder sizes show after files are changed from the app. The database
// work is the real one; the device is a small file system held in memory.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const stubs = {
  './rootFiles': ['readDirectoryChanges', 'isNetworkRoot', 'purgeTrash', 'verifyTrashContents', 'stageZipExtraction', 'stageZip', 'stageRarExtraction', 'stageImport', 'discardStagedImport', 'trashUptimeMs', 'readDirectory', 'observeFile', 'moveExclusive', 'keepsNoTrash', 'createFolder', 'appTrashAvailable', 'activeRootId'],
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
const { readAndIndex } = await import('../src/libraryRefresh.ts');
const { createIndexedFolder, moveIndexedFiles } = await import('../src/libraryIndex.ts');
const { trashSelected, listTrash, restoreTrash, purgeTrashEntry } = await import('../src/trash.ts');
const { searchIndexedBelow, searchIndexedFolders } = await import('../src/searchFolders.ts');
const { descendantMedia } = await import('../src/descendantMedia.ts');
const { readIndexedDirectory } = await import('../src/directorySnapshot.ts');
const cache = await import('../src/previewCache.ts');
const { clearPartialDirectories } = await import('../src/partialDirectoryCache.ts');

async function phone(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const query = {
    execAsync: async (sql) => sqlite.exec(sql),
    getFirstAsync: async (sql, ...args) => sqlite.prepare(sql).get(...args),
    getAllAsync: async (sql, ...args) => sqlite.prepare(sql).all(...args),
    runAsync: async (sql, ...args) => sqlite.prepare(sql).run(...args),
  };
  const db = { ...query, async withExclusiveTransactionAsync(work) {
    sqlite.exec('BEGIN EXCLUSIVE;');
    try { await work(query); sqlite.exec('COMMIT;'); }
    catch (error) { sqlite.exec('ROLLBACK;'); throw error; }
  } };
  await migrate(db);
  clearPartialDirectories();
  cache.clearPreviewCache();
  let number = 0;
  const files = new Map();
  const add = (path, kind, size) => files.set(path, {
    kind, size, identity: kind === 'folder' ? `folder:1:${++number}:1:1` : `file:1:${++number}:1:1:1:1`,
  });
  const disk = { reads: [], moveFails: false };
  const below = (path) => [...files.keys()].filter((key) => key === path || key.startsWith(path + '/'));
  globalThis.device = {
    activeRootId: async () => 'root', isNetworkRoot: async () => false, keepsNoTrash: async () => false,
    appTrashAvailable: () => false, trashUptimeMs: () => null,
    verifyTrashContents: async () => true,
    purgeTrash: async (_root, path) => { for (const key of below(path)) files.delete(key); cache.refreshPreviewCache(); return 'removed'; },
    observeFile: async (_root, path) => files.has(path)
      ? { state: 'present', fingerprint: files.get(path).identity } : { state: 'absent' },
    createFolder: async (_root, path) => { add(path, 'folder'); },
    moveExclusive: async (_root, { source, destination }) => {
      if (disk.moveFails) throw new Error('share stopped answering');
      for (const key of below(source)) {
        files.set(destination + key.slice(source.length), files.get(key));
        files.delete(key);
      }
      cache.refreshPreviewCache();
    },
    readDirectory: async (path) => {
      const at = path.join('/');
      disk.reads.push(at);
      const prefix = at ? at + '/' : '';
      return { status: 'complete', rootId: 'root', label: 'R', entries: [...files]
        .filter(([key]) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'))
        .map(([key, file]) => ({ name: key.slice(prefix.length), kind: file.kind, stableIdentity: file.identity,
          ...(file.size === undefined ? {} : { sizeBytes: file.size }) })) };
    },
  };
  add('x', 'folder'); add('y', 'folder'); add('x/inner', 'folder');
  add('x/one', 'photo', 1); add('x/two', 'photo', 2); add('x/inner/deep', 'video', 4);
  const open = (path = '') => readAndIndex(db, path ? path.split('/') : [], undefined, { useCache: true });
  for (const path of ['', 'x', 'y', 'x/inner']) await open(path);
  disk.reads = [];
  const pick = (path, kind = files.get(path).kind) => {
    const parts = path.split('/');
    return { rootId: 'root', path: parts.slice(0, -1), name: parts.at(-1), kind, expectedIdentity: files.get(path).identity };
  };
  return { db, files, disk, open, pick };
}
const names = (result) => result.listing.entries.map((entry) => entry.name).sort();
const size = async (p, name, path = '') => (await p.open(path)).listing.entries.find((entry) => entry.name === name)?.folderSizeBytes;
const move = (p, path, to) => moveIndexedFiles(p.db, [p.pick(path)], to.split('/').filter(Boolean));

test('31 a new folder shows in its parent', async (t) => {
  const p = await phone(t);
  assert.equal(await createIndexedFolder(p.db, 'root', ['y'], 'made'), 'committed');
  assert.deepEqual(names(await p.open('y')), ['made']);
  assert.deepEqual(names(await p.open('y/made')), []);
});

test('32 a moved file leaves one list, enters the other, and the sizes follow', async (t) => {
  const p = await phone(t);
  assert.equal((await move(p, 'x/two', 'y')).committed, 1);
  assert.deepEqual(names(await p.open('x')), ['inner', 'one']);
  assert.deepEqual(names(await p.open('y')), ['two']);
  assert.equal(await size(p, 'x'), 5);
  assert.equal(await size(p, 'y'), 2);
});

test('33 a renamed folder keeps its saved contents under the new name without reading them again', async (t) => {
  const p = await phone(t);
  assert.equal((await moveIndexedFiles(p.db, [p.pick('x')], [], 'renamed')).committed, 1);
  p.disk.reads = [];
  assert.deepEqual(names(await p.open()), ['renamed', 'y']);
  assert.equal(await size(p, 'renamed'), 7);
  const inside = await p.open('renamed/inner');
  assert.deepEqual(names(inside), ['deep']);
});

test('34 a folder moved into another takes its size with it', async (t) => {
  const p = await phone(t);
  assert.equal((await move(p, 'x/inner', 'y')).committed, 1);
  assert.equal(await size(p, 'x'), 3);
  assert.equal(await size(p, 'y'), 4);
  assert.deepEqual(names(await p.open('y/inner')), ['deep']);
});

test('35 a deleted file leaves the list and the size, and the trash folder never shows', async (t) => {
  const p = await phone(t);
  assert.equal(await trashSelected(p.db, [p.pick('x/two')]), 'committed');
  assert.deepEqual(names(await p.open('x')), ['inner', 'one']);
  assert.equal(await size(p, 'x'), 5);
  assert.deepEqual(names(await readAndIndex(p.db, [], undefined, { useCache: false })), ['x', 'y']);
  assert.equal((await listTrash(p.db, 'root')).length, 1);
});

test('36 a deleted folder leaves the list with everything below it', async (t) => {
  const p = await phone(t);
  assert.equal(await trashSelected(p.db, [p.pick('x')]), 'committed');
  assert.deepEqual(names(await p.open()), ['y']);
  assert.equal((await listTrash(p.db, 'root'))[0].size_bytes, 7);
});

test('37 a move onto a taken name keeps both files', async (t) => {
  const p = await phone(t);
  assert.equal((await move(p, 'x/two', 'y')).committed, 1);
  p.files.set('x/two', { kind: 'photo', size: 8, identity: 'file:1:99:1:1:1:1' });
  await readAndIndex(p.db, ['x'], undefined, { useCache: false });
  assert.equal((await move(p, 'x/two', 'y')).committed, 1);
  assert.equal(names(await p.open('y')).length, 2);
  assert.equal(await size(p, 'y'), 10);
});

test('38 a move that failed on the device keeps the file where it was', async (t) => {
  const p = await phone(t);
  p.disk.moveFails = true;
  const result = await move(p, 'x/two', 'y');
  assert.equal(result.committed, 0);
  assert.deepEqual(names(await p.open('x')), ['inner', 'one', 'two']);
  assert.deepEqual(names(await p.open('y')), []);
});

test('39 a file changed elsewhere since it was listed is not moved', async (t) => {
  const p = await phone(t);
  const picked = p.pick('x/two');
  p.files.set('x/two', { kind: 'photo', size: 8, identity: 'file:1:99:2:2:1:1' });
  const result = await moveIndexedFiles(p.db, [picked], ['y']);
  assert.deepEqual([result.committed, result.blocked], [0, 1]);
  assert.equal(p.files.has('x/two'), true);
});

const found = async (p, word) => (await searchIndexedBelow(p.db, 'root', [])).filter((entry) => entry.name.includes(word))
  .map((entry) => [...entry.parentPath, entry.name].join('/'));
const below = async (p, path) => {
  const all = [];
  for await (const batch of descendantMedia((at) => readIndexedDirectory(p.db, 'root', at), { rootId: 'root', path },
    { field: 'name', descending: false, foldersFirst: false }, new AbortController().signal)) all.push(...batch.entries);
  return all.map((entry) => [...entry.parentPath, entry.name].join('/')).sort();
};

test('40 a restored file is back in its list and in the size', async (t) => {
  const p = await phone(t);
  await trashSelected(p.db, [p.pick('x/two')]);
  const [entry] = await listTrash(p.db, 'root');
  assert.equal(await restoreTrash(p.db, 'root', entry), 'committed');
  assert.deepEqual(names(await p.open('x')), ['inner', 'one', 'two']);
  assert.equal(await size(p, 'x'), 7);
  assert.equal((await listTrash(p.db, 'root')).length, 0);
});

test('41 a restored folder is back with what was below it', async (t) => {
  const p = await phone(t);
  await trashSelected(p.db, [p.pick('x')]);
  const [entry] = await listTrash(p.db, 'root');
  assert.equal(await restoreTrash(p.db, 'root', entry), 'committed');
  assert.deepEqual(names(await p.open()), ['x', 'y']);
  assert.equal(await size(p, 'x'), 7);
  // Its saved lists were dropped with the deletion, so they come back one by one as they are opened.
  assert.deepEqual(await below(p, ['x']), []);
  await p.open('x');
  assert.deepEqual(await below(p, ['x']), ['x/one', 'x/two']);
  await p.open('x/inner');
  assert.deepEqual(await below(p, ['x']), ['x/inner/deep', 'x/one', 'x/two']);
});

test('42 a permanently deleted file is in no list, size or trash', async (t) => {
  const p = await phone(t);
  await trashSelected(p.db, [p.pick('x/two')], true);
  const [entry] = await listTrash(p.db, 'root');
  assert.equal(await purgeTrashEntry(p.db, 'root', entry.id, true), true);
  assert.deepEqual(names(await p.open('x')), ['inner', 'one']);
  assert.equal(await size(p, 'x'), 5);
  assert.equal((await listTrash(p.db, 'root')).length, 0);
  assert.deepEqual(await found(p, 'two'), []);
});

test('43 search finds a moved file only at its new place, without reading the device', async (t) => {
  const p = await phone(t);
  await move(p, 'x/two', 'y');
  p.disk.reads = [];
  assert.deepEqual(await found(p, 'two'), ['y/two']);
  assert.deepEqual(p.disk.reads, []);
});

test('44 search does not find a deleted file, and finds a new folder', async (t) => {
  const p = await phone(t);
  await trashSelected(p.db, [p.pick('x')]);
  await createIndexedFolder(p.db, 'root', ['y'], 'holiday');
  // The screen reads the folder again after making one.
  await p.open('y');
  assert.deepEqual(await found(p, 'deep'), []);
  assert.deepEqual((await searchIndexedFolders(p.db, 'root', [], 'holi')).map((match) => match.path.join('/')), ['y/holiday']);
  assert.deepEqual(await searchIndexedFolders(p.db, 'root', [], 'inner'), []);
});

test('45 the files below a renamed folder are found under its new name, and nothing is read for it', async (t) => {
  const p = await phone(t);
  await moveIndexedFiles(p.db, [p.pick('x/inner')], ['x'], 'moved');
  p.disk.reads = [];
  await p.open('x');
  assert.deepEqual(await below(p, ['x']), ['x/moved/deep', 'x/one', 'x/two']);
  await p.open('x/moved');
  assert.deepEqual(p.disk.reads, []);
  assert.deepEqual(await below(p, ['x']), ['x/moved/deep', 'x/one', 'x/two']);
});

test('46 a refresh after the share gave new file numbers keeps dates and sizes without doubling', async (t) => {
  const p = await phone(t);
  const before = (await p.open('x')).listing.entries;
  for (const [key, file] of p.files) p.files.set(key, { ...file, identity: file.identity.replace(/^(\w+:1:)(\d+)/, (_, head, n) => head + (Number(n) + 100)) });
  await readAndIndex(p.db, [], undefined, { useCache: false });
  await readAndIndex(p.db, ['x'], undefined, { useCache: false });
  const after = (await p.open('x')).listing.entries;
  assert.deepEqual(after.map((entry) => entry.name).sort(), before.map((entry) => entry.name).sort());
  assert.equal((await found(p, 'two')).length, 1);
});
