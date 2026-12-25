// Cache scenarios, run through the real code on a real index. Only the modules that touch the device
// are replaced, so each one counts how often the device was asked.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const stubs = {
  './rootFiles': ['getThumbnail', 'activeRootId', 'isNetworkRoot', 'observeFile', 'readDirectoryChanges', 'createFolder', 'moveExclusive',
    'trashUptimeMs', 'purgeTrash', 'moveToTrash', 'validateDirectory', 'readDirectory', 'readTextFile'],
  './archiveDisposal': ['readPublicDirectory', 'publicListing'],
  './importFiles': ['reconcileImports'],
  './trash': ['reconcileTrashRestores'],
};
registerHooks({
  resolve(specifier, context, next) {
    // Sends the development trace to the computer; nothing to do with what is cached.
    if (specifier === './libraryInteractionTrace') return { url: 'data:text/javascript,export const traceLibraryEvent = () => {};', shortCircuit: true };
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
const { invalidateDirectoryListing } = await import('../src/directorySnapshot.ts');
const { readPreviewDirectory } = await import('../src/previewDirectory.ts');
const { clearPartialDirectories } = await import('../src/partialDirectoryCache.ts');
const { createThumbnailRequests } = await import('../src/thumbnailRequests.ts');
const cache = await import('../src/previewCache.ts');
const { folderScan, optimizeSelectedDirectory, reuseSelectedDirectory, resumeFolderScan } = await import('../src/optimizeSelectedDirectory.ts');
const { coverNewFolders } = await import('../src/newFolderCovers.ts');
const { refreshCachedDirectory } = await import('../src/libraryRefresh.ts');
const { readDirectorySnapshot } = await import('../src/directorySnapshot.ts');

let number = 0;
const folder = (name) => ({ name, kind: 'folder', stableIdentity: 'folder:1:' + (++number) + ':1:1' });
const photo = (name) => ({ name, kind: 'photo', stableIdentity: 'file:1:' + (++number) + ':1:1:1:1', sizeBytes: 1 });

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
  const disk = { root: 'root', folders: new Map(), partial: false, reads: 0, read: [], thumbnails: [], asked: [], onRead: null };
  globalThis.device = {
    activeRootId: async () => disk.root, isNetworkRoot: async () => false, observeFile: async () => ({ state: 'absent' }),
    readPublicDirectory: async (_db, path) => {
      disk.reads++;
      disk.read.push(path.join('/'));
      disk.onRead?.(path.join('/'));
      return { status: 'complete', rootId: disk.root, label: 'R', partial: disk.partial,
        entries: [...disk.folders.get(disk.root + '/' + path.join('/')) ?? []] };
    },
    publicListing: async (_db, listing) => listing,
    validateDirectory: async () => true,
    getThumbnail: async (_root, path) => { disk.thumbnails.push(path); return { uri: path }; },
    // What the app does natively: describes only the names it was not told about.
    readDirectoryChanges: async (path, known) => {
      const now = disk.folders.get(disk.root + '/' + path.join('/')) ?? [];
      disk.asked.push(known.slice().sort());
      return { status: 'complete', rootId: disk.root, label: 'R',
        kept: known.filter((name) => now.some((entry) => entry.name === name)),
        entries: now.filter((entry) => !known.includes(entry.name)) };
    }, reconcileImports: async () => {}, reconcileTrashRestores: async () => true,
  };
  return {
    db, disk,
    put: (path, entries, root = disk.root) => disk.folders.set(root + '/' + path.join('/'), entries),
    /** Opening a folder. */
    open: (path = []) => readAndIndex(db, path, undefined, { useCache: true }),
    /** Pulling the list down. */
    refresh: (path = []) => readAndIndex(db, path, undefined, { useCache: false }),
  };
}
const names = (result) => (result.listing ?? result).entries.map((entry) => entry.name);
const cover = (p, path) => readPreviewDirectory(p.db, p.disk.root, path, new AbortController().signal);

test('1 a folder opened again is shown without reading the device', async (t) => {
  const p = await phone(t);
  p.put([], [photo('a')]);
  await p.open();
  const again = await p.open();
  assert.equal(again.cached, true);
  assert.equal(p.disk.reads, 1);
});

test('2 a file added elsewhere appears only after pulling to refresh', async (t) => {
  const p = await phone(t);
  p.put([], [photo('a')]);
  await p.open();
  p.put([], [...p.disk.folders.get('root/'), photo('b')]);
  assert.deepEqual(names(await p.open()), ['a']);
  assert.deepEqual(names(await p.refresh()).sort(), ['a', 'b']);
  assert.deepEqual(names(await p.open()).sort(), ['a', 'b']);
});

test('3 a file removed elsewhere disappears after pulling to refresh and stays gone', async (t) => {
  const p = await phone(t);
  const kept = photo('a');
  p.put([], [kept, photo('b')]);
  await p.open();
  p.put([], [kept]);
  await p.refresh();
  assert.deepEqual(names(await p.open()), ['a']);
});

test('4 after a file operation the changed folder is read again, and others are not', async (t) => {
  const p = await phone(t);
  p.put([], [folder('x'), folder('y')]);
  p.put(['x'], [photo('a')]);
  p.put(['y'], [photo('b')]);
  await p.open(); await p.open(['x']); await p.open(['y']);
  p.disk.reads = 0;
  await invalidateDirectoryListing(p.db, 'root', ['x']);
  await p.open(['x']); await p.open(['y']);
  assert.equal(p.disk.reads, 1);
});

test('5 another managed folder never shows the saved list of the previous one', async (t) => {
  const p = await phone(t);
  p.put([], [photo('a')], 'root');
  p.put([], [photo('z')], 'other');
  await p.open();
  p.disk.root = 'other';
  assert.deepEqual(names(await p.open()), ['z']);
  p.disk.root = 'root';
  p.disk.reads = 0;
  assert.deepEqual(names(await p.open()), ['a']);
  assert.equal(p.disk.reads, 0);
});

test('6 a partly read folder is kept for 30 seconds only and is never saved as complete', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const p = await phone(t);
  p.disk.partial = true;
  p.put([], [photo('a')]);
  await p.open();
  await p.open();
  assert.equal(p.disk.reads, 1);
  t.mock.timers.tick(30_000);
  await p.open();
  assert.equal(p.disk.reads, 2);
});

test('7 a folder that had no photo gets its new contents when the cover is looked up again', async (t) => {
  const p = await phone(t);
  p.put([], [folder('x')]);
  p.put(['x'], []);
  await p.open(); await p.open(['x']);
  assert.deepEqual(names(await cover(p, ['x'])), []);
  p.put(['x'], [photo('new')]);
  await p.refresh(['x']);
  assert.deepEqual(names(await cover(p, ['x'])), ['new']);
});

test('8 a cover lookup never reads the device', async (t) => {
  const p = await phone(t);
  p.put([], [folder('x')]);
  await p.open();
  p.disk.reads = 0;
  assert.equal((await cover(p, ['x'])).status, 'incomplete');
  assert.equal(p.disk.reads, 0);
});

test('9 the same thumbnail is made once, two at a time, and a failure can be tried again', async () => {
  const started = [];
  const releases = [];
  const request = createThumbnailRequests((...args) => new Promise((resolve, reject) => {
    started.push(args[1]);
    releases.push({ resolve, reject });
  }));
  const signal = new AbortController().signal;
  const of = (name) => request(['root', name, 'id', false, 0], signal);
  const first = of('a'), same = of('a'), second = of('b'), third = of('c');
  third.catch(() => {});
  assert.deepEqual(started, ['a', 'b']);
  releases[0].reject(new Error('failed'));
  await assert.rejects(first);
  await assert.rejects(same);
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(started, ['a', 'b', 'c']);
  releases[1].resolve('b'); releases[2].resolve('c');
  await Promise.all([second, third]);
  const again = of('a');
  assert.equal(started.length, 4);
  releases[3].resolve('a');
  assert.equal(await again, 'a');
});

test('10 the pictures kept in memory are bounded, and the recently used ones stay', () => {
  cache.clearPreviewCache();
  const generation = cache.previewCacheGeneration();
  for (let i = 0; i < 512; i++) cache.putPreviewCache('k' + i, { uri: 'u' }, generation);
  cache.getPreviewCache('k0');
  cache.putPreviewCache('k512', { uri: 'u' }, generation);
  assert.ok(cache.peekPreviewCache('k0'));
  assert.equal(cache.peekPreviewCache('k1'), undefined);
});

const scanned = async () => { for (let i = 0; i < 500 && folderScan.running(); i++) await new Promise((done) => setImmediate(done)); };
async function choose(p) {
  const signal = new AbortController().signal;
  const root = await reuseSelectedDirectory(p.db, p.disk.root, signal)
    ?? (await optimizeSelectedDirectory(p.db, p.disk.root, { signal, check: true })).root;
  await scanned();
  return root;
}
/** a and b hold photos, b/c is below b. */
function tree(p) {
  p.put([], [folder('a'), folder('b'), photo('top')]);
  p.put(['a'], [photo('a2'), photo('a1')]);
  p.put(['b'], [folder('c'), photo('b1')]);
  p.put(['b', 'c'], [photo('c1')]);
}
/** What pulling the list down does: this folder first, then covers for folders that just appeared. */
async function pull(p, path = []) {
  const signal = new AbortController().signal;
  const result = await readAndIndex(p.db, path, undefined, { useCache: false, changesOnly: true, signal });
  await coverNewFolders({ rootId: p.disk.root, path, entries: result.listing.entries, signal,
    saved: async (target) => (await readDirectorySnapshot(p.db, p.disk.root, target))?.listing ?? null,
    read: async (target) => (await refreshCachedDirectory(p.db, target, p.disk.root, signal)).listing,
    ready: () => {}, failed: (error) => { throw error; } });
  return result;
}

test('11 choosing a managed folder for the first time saves every folder and asks for one cover each', async (t) => {
  const p = await phone(t);
  tree(p);
  await choose(p);
  assert.deepEqual(p.disk.read.sort(), ['', 'a', 'b', 'b/c']);
  // The first photo by name. The top folder has no card of its own, so it gets none.
  assert.deepEqual(p.disk.thumbnails.sort(), ['a/a1', 'b/b1', 'b/c/c1']);
  p.disk.reads = 0;
  for (const path of [[], ['a'], ['b'], ['b', 'c']]) assert.equal((await p.open(path)).cached, true);
  assert.equal(p.disk.reads, 0);
});

test('12 choosing the same folder again compares names only, and asks for each cover again', async (t) => {
  const p = await phone(t);
  tree(p);
  await choose(p);
  p.disk.read = []; p.disk.thumbnails = []; p.disk.asked = [];
  await choose(p);
  // No folder is read in full. A cover that is still kept is answered from the cache.
  assert.deepEqual(p.disk.read, []);
  assert.deepEqual(p.disk.asked, [['a', 'b', 'top'], ['a1', 'a2'], ['b1', 'c'], ['c1']]);
  assert.deepEqual(p.disk.thumbnails.sort(), ['a/a1', 'b/b1', 'b/c/c1']);
});

test('13 organizing that was cut off reads only the folders not saved yet', async (t) => {
  const p = await phone(t);
  tree(p);
  p.disk.onRead = (path) => { if (path === 'b') folderScan.cancel(); };
  await choose(p);
  p.disk.onRead = null; p.disk.read = [];
  await resumeFolderScan(p.db, 'root');
  await scanned();
  assert.deepEqual(p.disk.read.sort(), ['b', 'b/c']);
  p.disk.read = [];
  await resumeFolderScan(p.db, 'root');
  assert.deepEqual(p.disk.read, []);
});

test('14 pulling to refresh asks only about new names and makes covers only for new folders', async (t) => {
  const p = await phone(t);
  tree(p);
  await choose(p);
  const [a, , top] = p.disk.folders.get('root/');
  p.put([], [a, top, folder('d')]);
  p.put(['d'], [photo('d1')]);
  p.disk.read = []; p.disk.thumbnails = [];
  const result = await pull(p);
  assert.deepEqual(p.disk.asked, [['a', 'b', 'top']]);
  // Only the new folder is read in full.
  assert.deepEqual(p.disk.read, ['d']);
  assert.deepEqual(names(result).sort(), ['a', 'd', 'top']);
  assert.deepEqual(names(await cover(p, ['d'])), ['d1']);
});

test('15 pulling to refresh keeps the saved details of a file replaced under the same name', async (t) => {
  const p = await phone(t);
  p.put([], [photo('same')]);
  await p.open();
  p.put([], [{ ...photo('same'), sizeBytes: 999 }]);
  const result = await pull(p);
  assert.equal(result.listing.entries[0].sizeBytes, 1);
});

test('16 pulling to refresh a folder never saved reads all of it', async (t) => {
  const p = await phone(t);
  p.put([], [photo('a')]);
  await pull(p);
  assert.deepEqual(p.disk.read, ['']);
  assert.deepEqual(p.disk.asked, []);
});

const sizeOf = (result, name) => result.listing.entries.find((entry) => entry.name === name)?.folderSizeBytes;
const failNext = (p, error = new Error('share stopped answering')) => {
  p.disk.onRead = () => { p.disk.onRead = null; throw error; };
};

test('17 after a refresh that failed, the next opening reads the device again', async (t) => {
  const p = await phone(t);
  p.put([], [photo('a')]);
  await p.open();
  failNext(p);
  await assert.rejects(p.refresh());
  p.disk.reads = 0;
  assert.deepEqual(names(await p.open()), ['a']);
  assert.equal(p.disk.reads, 1);
});

test('18 a refresh that was cancelled keeps the saved list', async (t) => {
  const p = await phone(t);
  p.put([], [photo('a')]);
  await p.open();
  const controller = new AbortController();
  p.disk.onRead = () => controller.abort();
  await assert.rejects(readAndIndex(p.db, [], undefined, { useCache: false, signal: controller.signal }));
  p.disk.onRead = null; p.disk.reads = 0;
  assert.equal((await p.open()).cached, true);
  assert.equal(p.disk.reads, 0);
});

test('19 a folder renamed elsewhere shows under its new name, and the old name shows nothing saved', async (t) => {
  const p = await phone(t);
  tree(p);
  await choose(p);
  const [a, b, top] = p.disk.folders.get('root/');
  p.put([], [{ ...a, name: 'renamed' }, b, top]);
  p.put(['renamed'], p.disk.folders.get('root/a'));
  p.disk.folders.delete('root/a');
  const result = await pull(p);
  assert.deepEqual(names(result).sort(), ['b', 'renamed', 'top']);
  assert.equal(await readDirectorySnapshot(p.db, 'root', ['a']), null);
  assert.deepEqual(names(await p.open(['renamed'])).sort(), ['a1', 'a2']);
});

test('20 a folder deleted and made again under the same name never shows the old contents', async (t) => {
  const p = await phone(t);
  tree(p);
  await choose(p);
  const [, b, top] = p.disk.folders.get('root/');
  p.put([], [b, top]);
  await p.refresh();
  p.put([], [folder('a'), b, top]);
  p.put(['a'], [photo('fresh')]);
  await p.refresh();
  assert.deepEqual(names(await p.open(['a'])), ['fresh']);
});

test('21 switching the managed folder during a read saves nothing under the new one', async (t) => {
  const p = await phone(t);
  p.put([], [photo('a')], 'root');
  p.put([], [photo('z')], 'other');
  p.disk.onRead = () => { p.disk.onRead = null; p.disk.root = 'other'; };
  const result = await p.open();
  assert.equal(result.listing.status, 'needs_access');
  assert.equal(await readDirectorySnapshot(p.db, 'other', []), null);
  assert.deepEqual(names(await p.open()), ['z']);
});

test('22 choosing another folder while organizing stops the first one', async (t) => {
  const p = await phone(t);
  tree(p);
  p.put([], [folder('o')], 'other');
  p.put(['o'], [photo('o1')], 'other');
  p.disk.onRead = (path) => { if (path === 'a') { p.disk.onRead = null; p.disk.root = 'other'; } };
  await choose(p);
  p.disk.root = 'other'; p.disk.read = [];
  await choose(p);
  assert.deepEqual(p.disk.read.sort(), ['', 'o']);
  assert.equal(await readDirectorySnapshot(p.db, 'root', ['b']), null);
});

test('23 going back to a folder organized before reads nothing', async (t) => {
  const p = await phone(t);
  tree(p);
  p.put([], [photo('z')], 'other');
  await choose(p);
  p.disk.root = 'other'; await choose(p);
  p.disk.root = 'root'; p.disk.read = [];
  await choose(p);
  assert.deepEqual(p.disk.read, []);
});

test('24 after the app restarts, organized folders open without reading', async (t) => {
  const p = await phone(t);
  tree(p);
  await choose(p);
  // Everything held in memory goes; only the database stays.
  cache.clearPreviewCache(); clearPartialDirectories(); folderScan.cancel();
  p.disk.read = [];
  await resumeFolderScan(p.db, 'root');
  await p.open(['b', 'c']);
  assert.deepEqual(p.disk.read, []);
});

test('25 a cover lookup still running when its folder is saved again does not keep the old answer', async (t) => {
  const p = await phone(t);
  p.put([], [folder('x')]);
  p.put(['x'], [photo('old')]);
  await p.open(); await p.open(['x']);
  cache.clearPreviewCache();

  let release;
  const held = new Promise((done) => { release = done; });
  const original = p.db.withExclusiveTransactionAsync;
  let slow = true;
  p.db.withExclusiveTransactionAsync = async (work) => {
    if (!slow) return original(work);
    slow = false;
    let answer;
    await original(async (tx) => { answer = await work(tx); });
    await held;
    return answer;
  };
  const running = cover(p, ['x']);
  await new Promise((done) => setImmediate(done));
  p.put(['x'], [photo('new')]);
  await p.refresh(['x']);
  release();
  assert.deepEqual(names(await running), ['old']);
  assert.deepEqual(names(await cover(p, ['x'])), ['new']);

});

test('26 refreshing a subfolder updates the size shown on its card', async (t) => {
  const p = await phone(t);
  tree(p);
  await choose(p);
  assert.equal(sizeOf(await p.open(), 'a'), 2);
  p.put(['a'], [...p.disk.folders.get('root/a'), photo('a3')]);
  assert.equal(sizeOf(await p.open(), 'a'), 2);
  await p.refresh(['a']);
  assert.equal(sizeOf(await p.open(), 'a'), 3);
});

test('27 an empty folder is saved too and is not read again', async (t) => {
  const p = await phone(t);
  p.put([], [folder('empty')]);
  p.put(['empty'], []);
  await choose(p);
  p.disk.reads = 0;
  assert.deepEqual(names(await p.open(['empty'])), []);
  assert.equal(p.disk.reads, 0);
});

test('28 a folder that could not be read while organizing is read again next time', async (t) => {
  const p = await phone(t);
  tree(p);
  p.disk.onRead = (path) => { if (path === 'b') throw new Error('share stopped answering'); };
  await choose(p);
  p.disk.onRead = null; p.disk.read = [];
  await resumeFolderScan(p.db, 'root');
  await scanned();
  assert.deepEqual(p.disk.read.sort(), ['b', 'b/c']);
});

test('29 a thumbnail no one waits for any more is not made', async () => {
  const started = [];
  const releases = [];
  const request = createThumbnailRequests((_root, name) => new Promise((resolve) => { started.push(name); releases.push(resolve); }));
  const stay = new AbortController().signal;
  const leave = new AbortController();
  const running = [request(['r', 'a', 'i', false, 0], stay), request(['r', 'b', 'i', false, 0], stay)];
  const gone = request(['r', 'c', 'i', false, 0], leave.signal);
  leave.abort();
  releases[0]('a'); releases[1]('b');
  await Promise.all(running);
  assert.equal(await gone, null);
  assert.deepEqual(started, ['a', 'b']);
});

test('30 clearing the cache drops the kept pictures; a file change only looks them up again', () => {
  const generation = cache.previewCacheGeneration();
  cache.putPreviewCache('one', { uri: 'u' }, generation);
  cache.refreshPreviewCache();
  assert.equal(cache.peekPreviewCache('one'), undefined);
  assert.deepEqual(cache.lastPreview('one'), { uri: 'u' });
  // An answer that was asked for before the change is not kept.
  cache.putPreviewCache('one', { uri: 'late' }, generation);
  assert.equal(cache.peekPreviewCache('one'), undefined);
  cache.clearPreviewCache();
  assert.equal(cache.lastPreview('one'), undefined);
});

test('choosing the same folder again shows that it is being organized', async (t) => {
  const p = await phone(t);
  tree(p);
  await choose(p);
  const states = [];
  t.after(folderScan.subscribe(() => states.push(folderScan.state())));
  await choose(p);
  assert.ok(states.includes('running'), states.join());
  assert.equal(folderScan.state(), 'done');
});

test('choosing the same folder again finds a new folder far below and reads only that one', async (t) => {
  const p = await phone(t);
  tree(p);
  await choose(p);
  p.put(['b', 'c'], [...p.disk.folders.get('root/b/c'), folder('new')]);
  p.put(['b', 'c', 'new'], [photo('n1')]);
  p.disk.read = []; p.disk.thumbnails = [];
  await choose(p);
  assert.deepEqual(p.disk.read, ['b/c/new']);
  assert.ok(p.disk.thumbnails.includes('b/c/new/n1'));
  p.disk.reads = 0;
  assert.deepEqual(names(await p.open(['b', 'c'])), ['c1', 'new']);
  assert.deepEqual(names(await p.open(['b', 'c', 'new'])), ['n1']);
  assert.equal(p.disk.reads, 0);
});

test('choosing the same folder again drops what was removed elsewhere', async (t) => {
  const p = await phone(t);
  tree(p);
  await choose(p);
  p.put(['b'], p.disk.folders.get('root/b').filter(({ name }) => name !== 'c'));
  p.disk.read = [];
  await choose(p);
  assert.deepEqual(p.disk.read, []);
  assert.deepEqual(names(await p.open(['b'])), ['b1']);
  assert.equal(folderScan.state(), 'done');
});

test('a folder that stops answering keeps its saved list, and the others are still checked', async (t) => {
  const p = await phone(t);
  tree(p);
  await choose(p);
  const answer = globalThis.device.readDirectoryChanges;
  globalThis.device.readDirectoryChanges = async (path, known) =>
    path.join('/') === 'a' ? { status: 'incomplete' } : answer(path, known);
  p.disk.thumbnails = [];
  await choose(p);
  assert.deepEqual(p.disk.thumbnails.sort(), ['b/b1', 'b/c/c1']);
  assert.deepEqual(names(await p.open(['a'])).sort(), ['a1', 'a2']);
  assert.equal(folderScan.state(), 'partial');
});

test('when the top folder cannot be compared the saved list still opens', async (t) => {
  const p = await phone(t);
  tree(p);
  await choose(p);
  globalThis.device.readDirectoryChanges = async () => ({ status: 'incomplete' });
  assert.deepEqual(names(await choose(p)).sort(), ['a', 'b', 'top']);
});

test('starting the app again compares nothing and makes nothing', async (t) => {
  const p = await phone(t);
  tree(p);
  await choose(p);
  p.disk.read = []; p.disk.thumbnails = []; p.disk.asked = [];
  await resumeFolderScan(p.db, 'root');
  await scanned();
  assert.deepEqual([p.disk.read, p.disk.thumbnails, p.disk.asked], [[], [], []]);
});

test('choosing an unchanged folder of 200 folders again asks each for its names once and writes nothing', async (t) => {
  const p = await phone(t);
  p.put([], Array.from({ length: 200 }, (_, i) => folder('f' + i)));
  for (let i = 0; i < 200; i++) p.put(['f' + i], Array.from({ length: 20 }, (_, j) => photo('p' + j)));
  await choose(p);
  p.disk.read = []; p.disk.thumbnails = []; p.disk.asked = [];
  const changed = async () => (await p.db.getFirstAsync('SELECT total_changes() AS rows;')).rows;
  const before = await changed();
  let snapshots = 0;
  const { withExclusiveTransactionAsync } = p.db;
  p.db.withExclusiveTransactionAsync = (...a) => { snapshots++; return withExclusiveTransactionAsync(...a); };
  await choose(p);
  assert.deepEqual([p.disk.read.length, p.disk.asked.length, p.disk.thumbnails.length], [0, 201, 200]);
  assert.equal(await changed() - before, 0);
  // Each folder's saved list is read to compare it, to confirm it and to find its cover.
  assert.ok(snapshots <= 201 * 3 + 5, `${snapshots} saved lists read`);
});

test('a picture made before is shown while others are being made, and is not made again', async () => {
  const started = [];
  const releases = [];
  const kept = new Map([['old', 'kept']]);
  const request = createThumbnailRequests(
    (_root, name) => new Promise((resolve) => { started.push(name); releases.push(resolve); }),
    async (_root, name) => { if (name === 'broken') throw new Error('lookup failed'); return kept.get(name) ?? null; });
  const signal = new AbortController().signal;
  const of = (name) => request(['r', name, 'i', true, 0], signal);
  const settle = () => new Promise((done) => setImmediate(done));
  const a = of('a'), b = of('broken'), c = of('c');
  await settle();
  // Making stays at two at a time, and a failed lookup only means it is made.
  assert.deepEqual(started, ['a', 'broken']);
  assert.equal(await of('old'), 'kept');
  assert.deepEqual(started, ['a', 'broken']);
  releases[0]('a'); await settle();
  assert.deepEqual(started, ['a', 'broken', 'c']);
  releases[1]('b'); releases[2]('c');
  assert.deepEqual(await Promise.all([a, b, c]), ['a', 'b', 'c']);
});

test('a picture scrolled away while it was looked up is not made', async () => {
  const started = [];
  const request = createThumbnailRequests(async (_root, name) => { started.push(name); return name; }, async () => null);
  const leave = new AbortController();
  const gone = request(['r', 'a', 'i', true, 0], leave.signal);
  leave.abort();
  assert.equal(await gone, null);
  assert.deepEqual(started, []);
});
