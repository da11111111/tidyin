// After the app changes files, the list it shows must be the one a full read would give, without
// making that full read. The database work is the real one; the device is held in memory.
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
const { readAndIndex, refreshCachedDirectory } = await import('../src/libraryRefresh.ts');
const { createIndexedFolder, moveIndexedFiles } = await import('../src/libraryIndex.ts');
const { trashSelected, listTrash, restoreTrash, purgeTrashEntry } = await import('../src/trash.ts');
const { readDirectorySnapshot } = await import('../src/directorySnapshot.ts');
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
  const disk = { reads: [], changeReads: [], moveFails: false, moving: null };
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
      await disk.moving?.();
      for (const key of below(source)) {
        files.set(destination + key.slice(source.length), files.get(key));
        files.delete(key);
      }
      cache.refreshPreviewCache();
    },
    readDirectoryChanges: async (path, known) => {
      const at = disk.reads.length;
      const all = await globalThis.device.readDirectory(path);
      disk.reads.length = at;
      disk.changeReads.push(path.join('/'));
      return { ...all, entries: all.entries.filter((entry) => !known.includes(entry.name)),
        kept: all.entries.filter((entry) => known.includes(entry.name)).map((entry) => entry.name) };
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
  return { db, files, disk, open, pick, add, sqlite };
}
const listed = (result) => ({ indexed: result.indexed, recovery: result.recoveryPending,
  entries: result.listing.entries.map(({ name, kind, stableIdentity, sizeBytes, folderSizeBytes }) =>
    ({ name, kind, stableIdentity, sizeBytes, folderSizeBytes })).sort((a, b) => a.name < b.name ? -1 : 1) });
const rows = (p) => p.sqlite.prepare(`SELECT relative_path, kind, state, provider_id, size_bytes FROM items
  WHERE state <> 'trashed' ORDER BY relative_path;`).all().map((row) => ({ ...row }));
const moved = (result) => assert.equal(result.committed, 1);
const move = (p, path, to) => moveIndexedFiles(p.db, [p.pick(path)], to ? to.split('/') : []);
const restore = async (p, path) => {
  assert.equal(await trashSelected(p.db, [p.pick(path)]), 'committed');
  const [entry] = await listTrash(p.db, 'root');
  assert.equal(await restoreTrash(p.db, 'root', entry), 'committed');
};
const purge = async (p, path) => {
  assert.equal(await trashSelected(p.db, [p.pick(path)], true), 'committed');
  const [entry] = await listTrash(p.db, 'root');
  assert.equal(await purgeTrashEntry(p.db, 'root', entry.id, true), true);
};

/** What is done, and the folders it changes. */
const changes = {
  'delete a file': [['x'], async (p) => assert.equal(await trashSelected(p.db, [p.pick('x/two')]), 'committed')],
  'delete a folder': [['x'], async (p) => assert.equal(await trashSelected(p.db, [p.pick('x/inner')]), 'committed')],
  'delete at the top': [[''], async (p) => assert.equal(await trashSelected(p.db, [p.pick('x')]), 'committed')],
  'remove for good': [['x'], (p) => purge(p, 'x/two')],
  'remove a folder for good': [['x'], (p) => purge(p, 'x/inner')],
  'put back a file': [['x'], (p) => restore(p, 'x/two')],
  'put back a folder': [['x'], (p) => restore(p, 'x/inner')],
  'rename a file': [['x'], async (p) => moved(await moveIndexedFiles(p.db, [p.pick('x/two')], ['x'], 'new'))],
  'rename a folder': [['x', 'x/new'], async (p) => moved(await moveIndexedFiles(p.db, [p.pick('x/inner')], ['x'], 'new'))],
  'move a file': [['x', 'y'], async (p) => moved(await move(p, 'x/two', 'y'))],
  'move a folder': [['x', 'y', 'y/inner'], async (p) => moved(await move(p, 'x/inner', 'y'))],
  'move to the top': [['x', ''], async (p) => moved(await move(p, 'x/two', ''))],
  'make a folder': [['y'], async (p) => assert.equal(await createIndexedFolder(p.db, 'root', ['y'], 'made'), 'committed')],
  'delete, then take its name': [['x'], async (p) => {
    assert.equal(await trashSelected(p.db, [p.pick('x/two')]), 'committed');
    moved(await moveIndexedFiles(p.db, [p.pick('x/one')], ['x'], 'two'));
  }],
};

for (const [name, [folders, change]] of Object.entries(changes)) {
  for (const outside of [false, true]) {
    test(name + (outside ? ', while the computer changes files too' : '') + ': the lists are those of a full read', async (t) => {
      const show = async (options) => {
        const p = await phone(t);
        await change(p);
        if (outside) p.add((folders[0] ? folders[0] + '/' : '') + 'fromPC', 'photo', 9);
        const lists = [];
        for (const folder of folders) lists.push(listed(await readAndIndex(p.db, folder ? folder.split('/') : [], undefined, options)));
        return { lists, rows: rows(p) };
      };
      assert.deepEqual(await show({ changesOnly: true }), await show({}));
    });
  }
  test(name + ': nothing is read in full afterwards', async (t) => {
    const p = await phone(t);
    await change(p);
    p.disk.reads = [];
    for (const folder of folders) {
      const path = folder ? folder.split('/') : [];
      if (name !== 'make a folder') assert.ok(await readDirectorySnapshot(p.db, 'root', path), `the saved list of "${folder}" is gone`);
      await readAndIndex(p.db, path, undefined, { changesOnly: true });
      await p.open(folder);
    }
    assert.deepEqual(p.disk.reads, []);
  });
}

/** Stops the next move halfway: the file is still at its old place and the app has written that it is going. */
function halfway(p) {
  let resume, reached;
  const there = new Promise((done) => { reached = done; });
  const gate = new Promise((done) => { resume = done; });
  p.disk.moving = async () => { p.disk.moving = null; reached(); await gate; };
  return { there, resume };
}
const running = {
  'a delete': [(p) => trashSelected(p.db, [p.pick('x/two')]), 'committed'],
  'a move': [async (p) => (await move(p, 'x/two', 'y')).committed, 1],
  'a rename': [async (p) => (await moveIndexedFiles(p.db, [p.pick('x/two')], ['x'], 'new')).committed, 1],
};
for (const [name, [run, done]] of Object.entries(running)) {
  test(`opening and refreshing folders during ${name} leaves it to finish`, async (t) => {
    const p = await phone(t);
    const gate = halfway(p);
    const operation = run(p);
    await gate.there;
    const reads = [p.open('y'), readAndIndex(p.db, ['x'], undefined, { changesOnly: true }), readAndIndex(p.db, [])];
    for (let i = 0; i < 20; i++) await new Promise((next) => setImmediate(next));
    gate.resume();
    assert.equal(await operation, done);
    for (const result of await Promise.all(reads)) assert.deepEqual([result.indexed, result.recoveryPending], [true, false]);
    assert.ok(!(await p.open('x')).listing.entries.some((entry) => entry.name === 'two'));
  });
}

test('a saved folder opens without waiting for the file being moved', async (t) => {
  const p = await phone(t);
  const gate = halfway(p);
  const operation = trashSelected(p.db, [p.pick('x/two')]);
  await gate.there;
  const opened = await Promise.race([p.open('x/inner'), new Promise((done) => setTimeout(done, 500, null))]);
  gate.resume();
  assert.equal(await operation, 'committed');
  assert.deepEqual(opened?.listing.entries.map((entry) => entry.name), ['deep']);
  assert.deepEqual([opened.indexed, opened.recoveryPending], [true, false]);
});

test('a folder read before a delete and saved after it does not bring the file back', async (t) => {
  const p = await phone(t);
  const { readDirectory } = globalThis.device;
  let resume;
  const gate = new Promise((done) => { resume = done; });
  globalThis.device.readDirectory = async (path) => {
    const listing = await readDirectory(path);
    globalThis.device.readDirectory = readDirectory;
    await gate;
    return listing;
  };
  const behind = refreshCachedDirectory(p.db, ['x'], 'root', new AbortController().signal);
  await new Promise((next) => setImmediate(next));
  assert.equal(await trashSelected(p.db, [p.pick('x/two')]), 'committed');
  resume();
  const names = (result) => result.listing.entries.map((entry) => entry.name).sort();
  assert.deepEqual(names(await behind), ['inner', 'one']);
  assert.deepEqual(names(await p.open('x')), ['inner', 'one']);
});

test('a folder read before another was made in it and saved after that does not lose the new one', async (t) => {
  const p = await phone(t);
  for (const path of ['', 'x']) await p.open(path);
  const { readDirectory } = globalThis.device;
  let read, resume;
  const reading = new Promise((done) => { read = done; });
  const held = new Promise((done) => { resume = done; });
  globalThis.device.readDirectory = async (...args) => { const seen = await readDirectory(...args); read(); await held; return seen; };
  const background = refreshCachedDirectory(p.db, ['x'], 'root', new AbortController().signal);
  await reading;
  globalThis.device.readDirectory = readDirectory;
  assert.equal(await createIndexedFolder(p.db, 'root', ['x'], 'made'), 'committed');
  resume(); await background;
  assert.ok((await p.open('x')).listing.entries.some((entry) => entry.name === 'made'));
});

test('a move the app stopped in the middle of is still settled by the next read', async (t) => {
  const p = await phone(t);
  p.disk.moveFails = true;
  p.sqlite.exec(`INSERT INTO operations (id, root_id, kind, state, created_at, updated_at) VALUES ('op', 'root', 'move', 'running', 1, 1);
    INSERT INTO operation_items (id, operation_id, "order", item_id, source_locator, destination_locator, expected_fingerprint, state)
      SELECT 'step', 'op', 1, id, 'x/two', 'y/two', provider_id, 'running' FROM items WHERE relative_path = 'x/two';`);
  p.files.set('y/two', p.files.get('x/two'));
  p.files.delete('x/two');
  const names = (result) => result.listing.entries.map((entry) => entry.name).sort();
  assert.deepEqual(names(await p.open('x')), ['inner', 'one']);
  assert.deepEqual(names(await p.open('y')), ['two']);
});
