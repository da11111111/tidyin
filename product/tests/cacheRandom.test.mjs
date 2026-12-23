// Many random operations in a row. After each one, what a screen shows must match the device. The database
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
const { trashSelected, listTrash, restoreTrash } = await import('../src/trash.ts');
const { searchIndexedBelow } = await import('../src/searchFolders.ts');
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
  return { db, files, disk, add };
}

/** A repeatable random sequence, so a failure can be run again from its number. */
const dice = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const parentOf = (path) => path.split('/').slice(0, -1).join('/');
const nameOf = (path) => path.split('/').at(-1);

async function run(t, seed, steps) {
  const p = await phone(t);
  const roll = dice(seed);
  const pick = (list) => list[Math.floor(roll() * list.length)];
  const log = [];
  const open = (path, useCache = true) => readAndIndex(p.db, path ? path.split('/') : [], undefined, { useCache });
  const hidden = (path) => path.split('/').some((part) => part.startsWith('.tidyin'));
  const visible = () => [...p.files.keys()].filter((key) => !hidden(key));
  const folders = () => ['', ...visible().filter((key) => p.files.get(key).kind === 'folder')];
  const childrenOf = (at) => visible().filter((key) => parentOf(key) === at);
  /** What the screen needs before an item can be picked: its folder, freshly shown. */
  const select = async (path) => {
    await open(parentOf(path));
    const parts = path.split('/');
    const file = p.files.get(path);
    return { rootId: 'root', path: parts.slice(0, -1), name: parts.at(-1), kind: file.kind, expectedIdentity: file.identity };
  };
  let made = 0;
  globalThis.device.readDirectoryChanges = async (path, known) => {
    const listing = await globalThis.device.readDirectory(path);
    return { ...listing, kept: known.filter((name) => listing.entries.some((entry) => entry.name === name)),
      entries: listing.entries.filter((entry) => !known.includes(entry.name)) };
  };
  p.add('a', 'folder'); p.add('b', 'folder'); p.add('a/c', 'folder');
  p.add('a/1', 'photo', 1); p.add('a/c/2', 'video', 2); p.add('b/3', 'photo', 3);
  for (const path of folders()) await open(path);

  const operations = {
    async create() {
      const at = pick(folders());
      await open(at);
      const name = 'n' + ++made;
      log.push(`create ${at}/${name}`);
      assert.equal(await createIndexedFolder(p.db, 'root', at ? at.split('/') : [], name), 'committed');
      await open(at);
    },
    async move() {
      const source = pick(visible());
      if (!source) return;
      const to = pick(folders().filter((at) => at !== parentOf(source) && at !== source && !at.startsWith(source + '/')));
      if (to === undefined) return;
      const item = await select(source);
      await open(to);
      log.push(`move ${source} -> ${to || '(top)'}`);
      const result = await moveIndexedFiles(p.db, [item], to ? to.split('/') : []);
      assert.deepEqual([result.committed, result.blocked], [1, 0]);
    },
    async rename() {
      const source = pick(visible());
      if (!source) return;
      const item = await select(source);
      const name = 'r' + ++made;
      log.push(`rename ${source} -> ${name}`);
      const at = parentOf(source);
      const result = await moveIndexedFiles(p.db, [item], at ? at.split('/') : [], name);
      assert.equal(result.committed, 1);
    },
    async remove() {
      const source = pick(visible());
      if (!source) return;
      const item = await select(source);
      // Every folder below is read before a folder is deleted, as the app does.
      log.push(`delete ${source}`);
      assert.equal(await trashSelected(p.db, [item]), 'committed');
    },
    async restore() {
      const entries = await listTrash(p.db, 'root');
      const entry = pick(entries);
      if (!entry) return;
      const at = parentOf(entry.original_locator);
      const there = !at || p.files.has(at);
      log.push(`restore ${entry.original_locator}${there ? '' : ' (to top)'}`);
      assert.equal(await restoreTrash(p.db, 'root', entry, there ? undefined : []), 'committed');
    },
    /** Something done on the computer, followed by pulling the list down. */
    async outside() {
      const at = pick(folders());
      const inside = childrenOf(at).filter((key) => p.files.get(key).kind !== 'folder');
      await open(at);
      if (inside.length && roll() < 0.5) {
        const gone = pick(inside);
        log.push(`outside delete ${gone}`);
        p.files.delete(gone);
      } else {
        const path = (at ? at + '/' : '') + 'o' + ++made;
        log.push(`outside add ${path}`);
        p.add(path, 'photo', 1 + Math.floor(roll() * 9));
      }
      await open(at, false);
    },
    /** A folder deleted, renamed or added on the computer, then the list above it pulled down
     * the way the app does it, asking only about what is new. */
    async outsideFolder() {
      const at = pick(folders());
      const inside = childrenOf(at).filter((key) => p.files.get(key).kind === 'folder');
      await open(at);
      const prefix = at ? at + '/' : '';
      const kind = inside.length ? Math.floor(roll() * 3) : 2;
      if (kind < 2) {
        const source = pick(inside);
        const target = kind === 1 ? prefix + 'q' + ++made : undefined;
        log.push(target ? `outside rename ${source} -> ${target}` : `outside delete folder ${source}`);
        for (const key of [...p.files.keys()].filter((each) => each === source || each.startsWith(source + '/'))) {
          if (target) p.files.set(target + key.slice(source.length), p.files.get(key));
          p.files.delete(key);
        }
      } else {
        const path = prefix + 'f' + ++made;
        log.push(`outside add folder ${path}`);
        p.add(path, 'folder');
        p.add(path + '/inside', 'photo', 5);
      }
      await readAndIndex(p.db, at ? at.split('/') : [], undefined, { useCache: false, changesOnly: true });
    },
    /** The app is closed and opened again: only the database stays. */
    async restart() {
      log.push('restart');
      cache.clearPreviewCache();
      clearPartialDirectories();
    },
    /** The share stops answering while the list is pulled down. */
    async offline() {
      const at = pick(folders());
      await open(at);
      log.push(`offline refresh ${at || '(top)'}`);
      const read = globalThis.device.readDirectory;
      globalThis.device.readDirectory = async () => { throw new Error('share stopped answering'); };
      try { await assert.rejects(open(at, false)); }
      finally { globalThis.device.readDirectory = read; }
    },
  };
  const names = Object.keys(operations);
  const counts = run.counts ??= Object.fromEntries(names.map((name) => [name, 0]));

  for (let step = 0; step < steps; step++) {
    try {
      const name = pick(names);
      counts[name]++;
      await operations[name]();
      // Every folder, opened from the top as a user would, matches what is on the device.
      for (const at of folders()) {
        const listing = (await open(at)).listing;
        assert.equal(listing.status, 'complete', `list ${at || '(top)'} ${listing.status}`);
        assert.deepEqual(listing.entries.map((entry) => entry.name).sort(), childrenOf(at).map(nameOf).sort(), `names in ${at || '(top)'}`);
      }
      // Once everything has been opened, the sizes are those of the files really below.
      for (const at of folders()) {
        for (const entry of (await open(at)).listing.entries) {
          if (entry.kind !== 'folder') continue;
          const path = (at ? at + '/' : '') + entry.name;
          const real = visible().filter((key) => key.startsWith(path + '/')).reduce((sum, key) => sum + (p.files.get(key).size ?? 0), 0);
          assert.equal(entry.folderSizeBytes ?? 0, real, `size of ${path}`);
        }
      }
      const found = (await searchIndexedBelow(p.db, 'root', [])).map((entry) => [...entry.parentPath, entry.name].join('/')).sort();
      assert.deepEqual(found, visible().sort(), 'search');
    } catch (error) {
      error.message = `seed ${seed}, step ${step}: ${error.message}\n${log.join('\n')}`;
      throw error;
    }
  }
}

const first = Number(process.env.TIDYIN_SEED ?? 1);
const runs = Number(process.env.TIDYIN_RUNS ?? 40);
test(`${runs} random sequences of 30 operations leave every list, size and search matching the device`, async (t) => {
  for (let seed = first; seed < first + runs; seed++) await run(t, seed, 30);
  console.log('COUNTS', JSON.stringify(run.counts));
});
