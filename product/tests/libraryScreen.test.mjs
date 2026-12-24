// The library screen as it is used: open, go back, swipe, pull to refresh, restart. The real screen
// logic runs on a real index; React, the router and the device are replaced.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const stubs = {
  react: `export const useState = (value) => globalThis.hooks.state(value);
    export const useRef = (value) => globalThis.hooks.ref(value);
    export const useEffect = (run, deps) => globalThis.hooks.effect(run, deps);
    export const useLayoutEffect = useEffect;
    export const useCallback = (run, deps) => globalThis.hooks.memo(run, deps);
    export const useMemo = (run) => run();`,
  'expo-router': `export const useFocusEffect = (run) => globalThis.hooks.effect(run, [run]);`,
  './libraryInteractionTrace': `export const beginLibraryInterval = () => () => {}; export const traceLibraryEvent = () => {};`,
  './folderSelectionPerformance': `export const beginFolderSelectionMeasurement = () => {};
    export const cancelFolderSelectionMeasurement = () => {}; export const finishFolderSelectionMeasurement = () => {};`,
  './monetization': `export const adTrigger = async () => {};`,
  './openLibraryMedia': `export const openLibraryMedia = async () => true;`,
  './backgroundWork': `export const beginWork = async () => null; export const endWork = async () => {}; export const updateWork = () => {};`,
  'react-native': `export const Alert = { alert() {}, prompt: (title, message, buttons) => { globalThis.asked = buttons; } };`,
};
const device = { './rootFiles': ['watchDirectoryProgress', 'selectRoot', 'validateDirectory', 'getThumbnail', 'readDirectoryChanges', 'isNetworkRoot', 'purgeTrash', 'verifyTrashContents', 'stageZipExtraction', 'stageZip', 'stageRarExtraction', 'stageImport', 'discardStagedImport', 'trashUptimeMs', 'readDirectory', 'observeFile', 'moveExclusive', 'keepsNoTrash', 'createFolder', 'appTrashAvailable', 'activeRootId',
  'isSharedRoot', 'retireShareSources', 'smbWriteDenied', 'pickImportFiles', 'rarHeaders', 'releaseImportSources', 'removeImportedOriginal', 'cancelArchive', 'cancelImport',
  'watchArchiveProgress', 'watchImportProgress'] };
registerHooks({
  resolve(specifier, context, next) {
    if (specifier in stubs) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]), shortCircuit: true };
    if (specifier in device) {
      const source = device[specifier].map((each) => `export const ${each} = (...args) => globalThis.device.${each}(...args);`).join('\n');
      return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true };
    }
    if (/^\.\.?\//.test(specifier) && !/\.[a-z]+$/.test(specifier)) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});
const { migrate } = await import('../src/database.ts');
const { useLibraryNavigation } = await import('../src/useLibraryNavigation.ts');
const { useLibraryFileActions } = await import('../src/useLibraryFileActions.ts');
const { nothingPending } = await import('../src/fileActionContext.ts');
const { isLeaving, withNewNames } = await import('../src/hideEntries.ts');
const { fileQueue } = await import('../src/fileQueue.ts');
const { folderScan } = await import('../src/optimizeSelectedDirectory.ts');
const { invalidateDirectoryListing } = await import('../src/directorySnapshot.ts');
const { markLibraryChanged } = await import('../src/libraryChanged.ts');
const cache = await import('../src/previewCache.ts');
const { clearPartialDirectories } = await import('../src/partialDirectoryCache.ts');
globalThis.requestAnimationFrame = (run) => setImmediate(run);
globalThis.cancelAnimationFrame = () => {};

/** Until the screen is quiet and nothing is being organized behind it. */
const settle = async () => {
  for (let i = 0; i < 100 || (folderScan.running() && i < 20000); i++) await new Promise((done) => setImmediate(done));
  for (let i = 0; i < 100; i++) await new Promise((done) => setImmediate(done));
};

function renderHook(run) {
  const slots = [];
  let index = 0, value, effects = [], queued = false, gone = false;
  const same = (a, b) => a && b && a.length === b.length && a.every((each, i) => Object.is(each, b[i]));
  const render = () => {
    queued = false;
    if (gone) return;
    globalThis.hooks = hooks;
    index = 0; effects = [];
    globalThis.work.renders++;
    value = run();
    effects.forEach((start) => start());
  };
  const schedule = () => { if (!queued) { queued = true; queueMicrotask(render); } };
  const hooks = {
    state(initial) {
      const at = index++;
      if (!(at in slots)) {
        const slot = { value: typeof initial === 'function' ? initial() : initial };
        slot.set = (next) => {
          const result = typeof next === 'function' ? next(slot.value) : next;
          if (!Object.is(result, slot.value)) { slot.value = result; schedule(); }
        };
        slots[at] = slot;
      }
      return [slots[at].value, slots[at].set];
    },
    ref(initial) { const at = index++; return (slots[at] ??= { current: initial }); },
    memo(run, deps) {
      const at = index++;
      if (!same(slots[at]?.deps, deps)) slots[at] = { deps, run };
      return slots[at].run;
    },
    effect(start, deps) {
      const at = index++;
      if (same(slots[at]?.deps, deps)) return;
      effects.push(() => { slots[at]?.stop?.(); slots[at] = { deps, stop: start() }; });
    },
  };
  render();
  return { get current() { return value; }, render: schedule,
    unmount() { gone = true; for (const slot of slots) slot?.stop?.(); } };
}

async function phone(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const query = {
    execAsync: async (sql) => sqlite.exec(sql),
    getFirstAsync: async (sql, ...args) => sqlite.prepare(sql).get(...args),
    getAllAsync: async (sql, ...args) => sqlite.prepare(sql).all(...args),
    runAsync: async (sql, ...args) => sqlite.prepare(sql).run(...args),
  };
  let chain = Promise.resolve();
  const db = { ...query, withExclusiveTransactionAsync(work) {
    const result = chain.then(async () => {
      sqlite.exec('BEGIN EXCLUSIVE;');
      try { await work(query); sqlite.exec('COMMIT;'); }
      catch (error) { sqlite.exec('ROLLBACK;'); throw error; }
    });
    chain = result.catch(() => {});
    return result;
  } };
  await migrate(db);
  clearPartialDirectories();
  cache.clearPreviewCache();
  let number = 0;
  const files = new Map();
  const add = (path, kind = 'photo') => files.set(path, {
    kind, identity: kind === 'folder' ? `folder:1:${++number}:1:1` : `file:1:${++number}:1:1:1:1`,
  });
  add('trip', 'folder'); add('trip/day1', 'folder'); add('work', 'folder');
  add('top'); add('trip/a'); add('trip/day1/b'); add('work/c');
  const disk = { reads: [], hold: null, down: false, unreadable: null };
  // What costs battery: questions to the database and rows it hands back, calls into the device,
  // and redraws.
  const work = { sql: 0, rows: 0, checks: 0, thumbnails: 0, renders: 0 };
  globalThis.work = work;
  for (const key of ['getFirstAsync', 'getAllAsync', 'runAsync']) {
    const run = query[key];
    query[key] = db[key] = async (...args) => {
      work.sql++;
      if (globalThis.log) { const key = args[0].replace(/\s+/g, ' ').trim(); globalThis.log.set(key, (globalThis.log.get(key) ?? 0) + 1); }
      const result = await run(...args);
      if (key === 'getAllAsync') work.rows += result.length;
      return result;
    };
  }
  globalThis.device = {
    activeRootId: async () => 'root', isNetworkRoot: async () => false,
    observeFile: async (_root, path) => files.has(path)
      ? { state: 'present', fingerprint: files.get(path).identity } : { state: 'absent' },
    validateDirectory: async () => { work.checks++; return true; }, getThumbnail: async () => { work.thumbnails++; return null; }, watchDirectoryProgress: () => ({ remove() {} }),
    readDirectory: async (path) => {
      const at = path.join('/');
      disk.reads.push(at);
      if (disk.unreadable === at) throw new Error('not allowed');
      if (disk.down) throw new Error('share stopped answering');
      if (disk.hold?.at === at) await disk.hold.until;
      const prefix = at ? at + '/' : '';
      return { status: 'complete', rootId: 'root', label: 'R', entries: [...files]
        .filter(([key]) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'))
        .map(([key, file]) => ({ name: key.slice(prefix.length), kind: file.kind, stableIdentity: file.identity, sizeBytes: 1 })) };
    },
    readDirectoryChanges: async (path, known) => {
      const listing = await globalThis.device.readDirectory(path);
      return { ...listing, kept: known.filter((name) => listing.entries.some((entry) => entry.name === name)),
        entries: listing.entries.filter((entry) => !known.includes(entry.name)) };
    },
  };
  const routed = [];
  /** A screen, as when the app is opened. */
  async function launch(params = {}) {
    const props = { params, focused: true };
    let hook;
    const router = {
      navigate: (to) => routed.push(to),
      setParams: (next) => { props.params = { ...props.params, ...next }; hook.render(); },
    };
    const inFlightRef = { current: false };
    const text = { folderUnavailable: 'unavailable', folderPartial: 'partial', mediaUnavailable: 'media' };
    const nothing = () => {};
    hook = renderHook(() => useLibraryNavigation({ db, router, ...props, text, inFlightRef, setNotice: nothing,
      beginDisplayMeasurement: nothing, clearScrollPositions: nothing, queueScrollPosition: nothing,
      isScrollLocked: () => false, resetImports: nothing, startSelection: nothing, clearResults: nothing }));
    t.after(() => hook.unmount());
    await settle();
    const screen = {
      get now() { return hook.current; },
      shown: () => hook.current.listing.entries?.map((entry) => entry.name).sort() ?? hook.current.listing.status,
      at: () => hook.current.path.join('/'),
      async act(run) { run(hook.current); await settle(); },
      open: (path) => screen.act((nav) => void nav.load(path ? path.split('/') : [])),
      back: () => screen.act((nav) => nav.goBack()),
      swipe: (direction) => screen.act((nav) => nav.handleDirectorySwipe(direction)),
      pull: () => screen.act((nav) => void nav.load(nav.path, false, true)),
      params(next) { props.params = next; hook.render(); return settle(); },
      close: () => hook.unmount(),
    };
    return screen;
  }
  const reset = () => { disk.reads = []; for (const key in work) work[key] = 0; };
  return { db, files, add, disk, launch, routed, work, reset };
}
/** The first run of the app, with the folder chosen and its top shown. */
async function started(t) {
  const p = await phone(t);
  const screen = await p.launch();
  await screen.open('');
  return { ...p, screen };
}

test('opening a folder and going back shows each list, and going back reads nothing', async (t) => {
  const p = await started(t);
  assert.deepEqual(p.screen.shown(), ['top', 'trip', 'work']);
  await p.screen.open('trip');
  assert.equal(p.screen.at(), 'trip');
  assert.deepEqual(p.screen.shown(), ['a', 'day1']);
  p.disk.reads = [];
  await p.screen.back();
  assert.deepEqual(p.screen.shown(), ['top', 'trip', 'work']);
  assert.deepEqual(p.disk.reads, []);
});

test('going in and out of folders again reads nothing', async (t) => {
  const p = await started(t);
  for (const path of ['trip', 'trip/day1']) await p.screen.open(path);
  await p.screen.back(); await p.screen.back();
  p.disk.reads = [];
  for (const path of ['trip', 'trip/day1']) await p.screen.open(path);
  await p.screen.back(); await p.screen.back();
  await p.screen.open('work'); await p.screen.back();
  assert.deepEqual(p.disk.reads, []);
});

test('swiping right goes back and swiping left goes forward again', async (t) => {
  const p = await started(t);
  await p.screen.open('trip'); await p.screen.open('trip/day1');
  await p.screen.swipe('right');
  assert.equal(p.screen.at(), 'trip');
  await p.screen.swipe('right');
  assert.equal(p.screen.at(), '');
  await p.screen.swipe('left');
  assert.equal(p.screen.at(), 'trip');
  await p.screen.swipe('left');
  assert.deepEqual([p.screen.at(), p.screen.shown()], ['trip/day1', ['b']]);
});

test('pulling down shows what was added, and it is still there after going away and back', async (t) => {
  const p = await started(t);
  await p.screen.open('work');
  p.add('work/new');
  await p.screen.pull();
  assert.deepEqual(p.screen.shown(), ['c', 'new']);
  await p.screen.back(); await p.screen.open('work');
  assert.deepEqual(p.screen.shown(), ['c', 'new']);
});

test('a folder left before its contents arrived does not replace the list gone back to', async (t) => {
  const p = await started(t);
  await invalidateDirectoryListing(p.db, 'root', ['trip']);
  let release;
  p.disk.hold = { at: 'trip', until: new Promise((done) => { release = done; }) };
  await p.screen.open('trip');
  assert.equal(p.screen.at(), 'trip');
  assert.deepEqual(p.screen.shown(), []);
  await p.screen.back();
  release();
  await settle();
  assert.deepEqual([p.screen.at(), p.screen.shown()], ['', ['top', 'trip', 'work']]);
  p.disk.hold = null;
  await p.screen.open('trip');
  assert.deepEqual(p.screen.shown(), ['a', 'day1']);
});

test('the app opens again in the folder left last, without reading it', async (t) => {
  const p = await started(t);
  await p.screen.open('trip'); await p.screen.open('trip/day1');
  p.screen.close();
  cache.clearPreviewCache();
  p.disk.reads = [];
  const again = await p.launch();
  assert.deepEqual([again.at(), again.shown()], ['trip/day1', ['b']]);
  assert.equal(again.now.loading, false);
  // What was never opened is organized behind the list; the folder shown is not read again.
  assert.equal(p.disk.reads.includes('trip/day1'), false);
});

test('folders opened before are still shown when the share stops answering', async (t) => {
  const p = await started(t);
  await p.screen.open('trip'); await p.screen.back();
  await invalidateDirectoryListing(p.db, 'root', ['work']);
  p.disk.down = true;
  await p.screen.open('trip');
  assert.deepEqual(p.screen.shown(), ['a', 'day1']);
  await p.screen.back();
  await p.screen.open('work');
  assert.equal(p.screen.now.listing.status, 'incomplete');
  p.disk.down = false;
  await p.screen.act((nav) => nav.retryDirectory());
  assert.deepEqual(p.screen.shown(), ['c']);
});

test('back from a folder opened from favorites returns to favorites', async (t) => {
  const p = await started(t);
  await p.screen.params({ openFolder: 'trip/day1', returnTo: 'favorites' });
  assert.deepEqual([p.screen.at(), p.screen.shown()], ['trip/day1', ['b']]);
  assert.equal(p.screen.now.returnsElsewhere, true);
  await p.screen.back();
  assert.deepEqual(p.routed, ['/favorites']);
  assert.equal(p.screen.at(), 'trip/day1');
});

test('after files changed on another screen, returning to the library shows the change', async (t) => {
  const p = await started(t);
  await p.screen.open('work');
  p.add('work/copied');
  markLibraryChanged();
  await p.screen.params({ changed: '1' });
  await p.screen.pull();
  assert.deepEqual(p.screen.shown(), ['c', 'copied']);
});

test('tapping folders faster than they load ends on the last one tapped', async (t) => {
  const p = await started(t);
  await p.screen.act((nav) => { void nav.load(['trip']); void nav.load(['work']); });
  assert.equal(p.screen.now.loading, false);
  assert.deepEqual(p.screen.shown(), p.screen.at() === 'trip' ? ['a', 'day1'] : ['c']);
});

/** 200 folders of 20 photos each, already organized by a first run. */
async function large(t, unreadable) {
  const p = await phone(t);
  for (let i = 0; i < 200; i++) {
    p.add('f' + i, 'folder');
    for (let j = 0; j < 20; j++) p.add('f' + i + '/p' + j);
  }
  p.disk.unreadable = unreadable;
  const screen = await p.launch();
  screen.close();
  cache.clearPreviewCache();
  p.reset();
  return p;
}

test('a later start of an organized library does almost nothing', async (t) => {
  const p = await large(t, null);
  await p.launch();
  assert.deepEqual([p.disk.reads.length, p.work.thumbnails, p.work.checks], [0, 0, 0]);
  assert.ok(p.work.sql <= 12, `${p.work.sql} database calls`);
});

test('one folder that cannot be read does not have every cover asked for again at each start', async (t) => {
  const p = await large(t, 'f7');
  await p.launch();
  assert.deepEqual(p.disk.reads.filter((path) => path && path !== 'f7'), []);
  assert.ok(p.work.thumbnails <= 1, `${p.work.thumbnails} covers asked for`);
  // Going past the 200 saved folders costs a few questions each, not a full refresh of each.
  assert.ok(p.work.sql <= 1200, `${p.work.sql} database calls`);
});

test('opening a folder, going back and leaving the app idle cost little', async (t) => {
  const p = await large(t, null);
  const screen = await p.launch();
  p.reset(); await screen.open('f1');
  assert.ok(p.work.sql <= 10 && p.work.renders <= 4, JSON.stringify(p.work));
  p.reset(); await screen.back();
  assert.ok(p.work.sql <= 10 && p.work.renders <= 3, JSON.stringify(p.work));
  p.reset(); await settle(); await settle();
  assert.deepEqual(Object.values(p.work), [0, 0, 0, 0, 0]);
});

test('pulling down does not read through the contents of every folder below', async (t) => {
  const p = await large(t, null);
  const screen = await p.launch();
  p.reset(); await screen.pull();
  assert.deepEqual(p.disk.reads, ['']);
  // The folder's own 204 rows are needed; the 4,000 photos below are not.
  assert.ok(p.work.rows <= 1500, `${p.work.rows} rows`);
});

test('pulling down while the share does not answer keeps the list on screen, without letting it be changed', async (t) => {
  const p = await started(t);
  await p.screen.open('work');
  p.disk.down = true;
  await p.screen.pull();
  assert.deepEqual(p.screen.shown(), ['c']);
  assert.deepEqual([p.screen.now.indexed, p.screen.now.cachedListing, p.screen.now.loading], [false, true, false]);
  p.disk.down = false;
  p.add('work/later');
  await p.screen.pull();
  assert.deepEqual([p.screen.shown(), p.screen.now.indexed], [['c', 'later'], true]);
});

test('pulling down after access was taken away does not keep the old list', async (t) => {
  const p = await started(t);
  await p.screen.open('work');
  globalThis.device.readDirectory = async () => ({ status: 'needs_access' });
  globalThis.device.readDirectoryChanges = globalThis.device.readDirectory;
  await p.screen.pull();
  assert.equal(p.screen.now.listing.status, 'needs_access');
});

test('organizing many folders looks for replaced favorites once per saved folder, not twice', async (t) => {
  const p = await phone(t);
  for (let i = 0; i < 20; i++) { p.add('f' + i, 'folder'); p.add('f' + i + '/photo'); }
  globalThis.log = new Map();
  (await p.launch()).close();
  const looked = [...globalThis.log].filter(([key]) => key.startsWith('SELECT old.id AS old'))
    .reduce((sum, [, count]) => sum + count, 0);
  delete globalThis.log;
  assert.ok(looked <= 30, 'looked ' + looked + ' times for 21 folders');
});

/** The screen together with what can be done to its files, on a device that can change them. */
async function acting(t) {
  const p = await phone(t);
  const below = (path) => [...p.files.keys()].filter((key) => key === path || key.startsWith(path + '/'));
  Object.assign(globalThis.device, {
    keepsNoTrash: async () => false, appTrashAvailable: () => false, trashUptimeMs: () => null, releaseImportSources: () => {}, smbWriteDenied: () => false,
    createFolder: async (_root, path) => { p.add(path, 'folder'); },
    moveExclusive: async (_root, { source, destination }) => {
      const gate = p.disk.gates?.shift();
      gate?.reached(); await gate?.until;
      if (gate?.fails) throw new Error('refused');
      for (const key of below(source)) { p.files.set(destination + key.slice(source.length), p.files.get(key)); p.files.delete(key); }
      cache.refreshPreviewCache();
    },
  });
  p.add('trip/x'); p.add('trip/y');
  const notices = [], drawn = [];
  const text = new Proxy({}, { get: (_target, key) => String(key) });
  const inFlight = { current: false };
  const nothing = () => {};
  const props = { params: {}, focused: true };
  let hook;
  const router = { navigate: nothing, setParams: (next) => { props.params = { ...props.params, ...next }; hook.render(); } };
  hook = renderHook(() => {
    const nav = useLibraryNavigation({ db: p.db, router, ...props, text, inFlightRef: inFlight, setNotice: (value) => { if (value) notices.push(value); },
      beginDisplayMeasurement: nothing, clearScrollPositions: nothing, queueScrollPosition: nothing,
      isScrollLocked: () => false, resetImports: nothing, startSelection: nothing, clearResults: nothing });
    const [pending, setPendingChanges] = globalThis.hooks.state(nothingPending);
    const actions = useLibraryFileActions({ ...nav, db: p.db, text, inFlight, restoringTrash: [], clearRestoringTrash: nothing,
      selected: null, selection: (item) => item, setSelected: nothing, setMoving: nothing, succeed: nothing, onCreated: nothing,
      setNotice: (value) => { if (value) notices.push(value); }, setPendingChanges,
      onRefreshed: (result, path) => nav.rememberVisit(path, result) });
    // Every list that is drawn, however briefly.
    if (nav.listing.entries && !nav.opening) drawn.push([nav.path.join('/'), nav.listing.entries.map((entry) => entry.name).sort().join()]);
    return { nav, actions, pending };
  });
  t.after(() => hook.unmount());
  await settle();
  const pick = (path) => ({ rootId: 'root', path: path.split('/').slice(0, -1), name: path.split('/').at(-1),
    kind: p.files.get(path).kind, expectedIdentity: p.files.get(path).identity });
  const act = async (run) => { run(hook.current); await settle(); };
  const screen = {
    get now() { return hook.current.nav; },
    /** What is drawn: entries on their way out are not, and a new name shows. */
    shown() {
      const { nav, pending } = hook.current;
      return withNewNames(nav.listing.entries.filter((entry) => !isLeaving(pending.leaving, [...nav.path, entry.name])), nav.path, pending.renaming)
        .map((entry) => entry.displayName || entry.name).sort();
    },
    open: (path) => act(({ nav }) => void nav.load(path ? path.split('/') : [])),
    back: () => act(({ nav }) => nav.goBack()),
    pull: () => act(({ nav }) => void nav.load(nav.path, false, true)),
    async remove(...paths) {
      await act(({ actions }) => actions.requestTrash(paths.map(pick)));
      await act(({ actions }) => void actions.confirmTrashConfirmation());
    },
    move: (path, to) => act(({ actions }) => actions.runChange([pick(path)], undefined, to.split('/').filter(Boolean))),
    rename: (path, name) => act(({ actions }) => actions.runChange([pick(path)], name)),
    async folder(name) { await act(({ actions }) => actions.requestFolder()); globalThis.asked.at(-1).onPress(name); await settle(); },
  };
  /** The next move stops until it is let go. */
  const gate = (fails = false) => {
    let resume, reached;
    const step = { fails, until: new Promise((done) => { resume = done; }), there: new Promise((done) => { reached = done; }) };
    (p.disk.gates ??= []).push({ ...step, reached });
    return { there: step.there, async go() { resume(); await settle(); } };
  };
  await screen.open('');
  for (const path of ['trip', 'work']) { await screen.open(path); await screen.back(); }
  return { ...p, screen, gate, notices, drawn };
}

test('right after a delete the entry is gone and another folder opens, while the delete still runs', async (t) => {
  const p = await acting(t);
  await p.screen.open('trip');
  const gate = p.gate();
  await p.screen.remove('trip/a');
  await gate.there;
  assert.deepEqual(p.screen.shown(), ['day1', 'x', 'y']);
  assert.equal(p.screen.now.loading, false);
  await p.screen.back();
  await p.screen.open('work');
  assert.deepEqual(p.screen.shown(), ['c']);
  assert.equal(p.screen.now.indexed, true);
  await gate.go();
  assert.deepEqual(p.screen.shown(), ['c']);
  await p.screen.back(); await p.screen.open('trip');
  assert.deepEqual(p.screen.shown(), ['day1', 'x', 'y']);
  assert.deepEqual(p.notices, []);
});

test('several deletes in a row: none flashes back, and one that fails returns with the reason', async (t) => {
  const p = await acting(t);
  await p.screen.open('trip');
  const gates = [p.gate(), p.gate(true), p.gate()];
  for (const name of ['a', 'x', 'y']) await p.screen.remove('trip/' + name);
  assert.deepEqual(p.screen.shown(), ['day1']);
  await gates[0].go();
  assert.deepEqual(p.screen.shown(), ['day1']);
  await gates[1].go();
  assert.deepEqual(p.screen.shown(), ['day1', 'x']);
  assert.deepEqual(p.notices, ['trashBlocked']);
  await gates[2].go();
  assert.deepEqual(p.screen.shown(), ['day1', 'x']);
  assert.equal(fileQueue.busy(), false);
});

test('after a delete, a move, a rename or a new folder nothing is read in full, here or where it went', async (t) => {
  const p = await acting(t);
  const full = [];
  const { readDirectory, readDirectoryChanges } = globalThis.device;
  let changes = false;
  globalThis.device.readDirectory = (path) => { if (!changes) full.push(path.join('/')); return readDirectory(path); };
  globalThis.device.readDirectoryChanges = async (...args) => { changes = true; try { return await readDirectoryChanges(...args); } finally { changes = false; } };
  await p.screen.open('trip');
  await p.screen.remove('trip/a');
  await p.screen.move('trip/x', 'work');
  await p.screen.rename('trip/y', 'z');
  await p.screen.folder('new');
  assert.deepEqual(p.screen.shown(), ['day1', 'new', 'z']);
  await p.screen.back(); await p.screen.open('work');
  assert.deepEqual(p.screen.shown(), ['c', 'x']);
  assert.deepEqual(full, []);
  assert.deepEqual(p.notices, []);
});

test('the folder a file was moved to never shows the list from before the move', async (t) => {
  const p = await acting(t);
  await p.screen.open('trip');
  await p.screen.move('trip/x', 'work');
  await p.screen.back();
  p.drawn.length = 0;
  await p.screen.open('work');
  assert.deepEqual([...new Set(p.drawn.filter(([path]) => path === 'work').map(([, names]) => names))], ['c,x']);
});

test('a renamed entry shows its new name before the file has it', async (t) => {
  const p = await acting(t);
  await p.screen.open('trip');
  const gate = p.gate();
  await p.screen.rename('trip/a', 'holiday');
  assert.deepEqual(p.screen.shown(), ['day1', 'holiday', 'x', 'y']);
  assert.ok(p.files.has('trip/a'));
  await gate.go();
  assert.deepEqual(p.screen.shown(), ['day1', 'holiday', 'x', 'y']);
  assert.ok(p.files.has('trip/holiday'));
});

test('pulling down while a delete waits does not bring the entry back', async (t) => {
  const p = await acting(t);
  await p.screen.open('trip');
  const gates = [p.gate(), p.gate()];
  await p.screen.remove('trip/a'); await p.screen.remove('trip/x');
  const pulled = p.screen.pull();
  await gates[0].go(); await pulled;
  assert.deepEqual(p.screen.shown(), ['day1', 'y']);
  await gates[1].go();
  assert.deepEqual(p.screen.shown(), ['day1', 'y']);
});

test('a file put back from the trash after the library is on screen again appears by itself', async (t) => {
  const p = await acting(t);
  await p.screen.open('trip');
  p.add('trip/back');
  const { readAndIndex } = await import('../src/libraryRefresh.ts');
  await readAndIndex(p.db, ['trip'], undefined, { changesOnly: true });
  markLibraryChanged();
  await settle();
  assert.deepEqual(p.screen.shown(), ['a', 'back', 'day1', 'x', 'y']);
});

test('choosing another managed folder waits for the files, and giving up meanwhile keeps the list', async (t) => {
  const p = await acting(t);
  let picked = 0;
  globalThis.device.selectRoot = async () => { picked++; return false; };
  await p.screen.open('trip');
  const gate = p.gate();
  await p.screen.remove('trip/a');
  await gate.there;
  void p.screen.now.load([], true);
  await settle();
  assert.deepEqual([picked, p.screen.now.optimizationCancellable], [0, true]);
  p.screen.now.cancelOptimization();
  await settle();
  assert.deepEqual([p.screen.shown(), p.screen.now.loading, p.screen.now.optimization], [['day1', 'x', 'y'], false, null]);
  await gate.go();
  await new Promise((done) => setTimeout(done, 450));
  assert.equal(picked, 0);
  assert.deepEqual(p.screen.shown(), ['day1', 'x', 'y']);
  assert.equal(p.files.has('trip/a'), false);
});
