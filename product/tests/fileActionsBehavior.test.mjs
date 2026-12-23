// Runs the real file-action hooks. Only React's state keeping, the dialogs and the
// modules that touch the device are replaced, so these hold while the code is rearranged.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const stubs = {
  react: `export const useState = (value) => globalThis.hooks.state(value);
    export const useRef = (value) => globalThis.hooks.ref(value);
    export const useEffect = (run, deps) => globalThis.hooks.effect(run, deps);
    export const useCallback = (run) => run;`,
  'react-native': `export const Alert = {
    alert: (title, message, buttons) => globalThis.fake.dialogs.push({ title, buttons }),
    prompt: (title, message, buttons) => globalThis.fake.dialogs.push({ title, message, buttons }),
  };`,
};
const device = {
  './database': ['readSetting', 'saveSetting'],
  './diagnostics': ['reportDiagnostic', 'reportException'],
  './libraryRefresh': ['readAndIndex'],
  './backgroundWork': ['beginWork', 'endWork', 'updateWork'],
  './monetization': ['adTrigger'],
  './importFiles': ['createZipFile', 'extractRarFiles', 'extractZipFile', 'importPickedFile'],
  './libraryIndex': ['createIndexedFolder', 'moveIndexedFiles'],
  './rootFiles': ['isNetworkRoot', 'isSharedRoot', 'keepsNoTrash', 'retireShareSources', 'pickImportFiles', 'rarHeaders', 'releaseImportSources', 'removeImportedOriginal',
    'cancelArchive', 'cancelImport', 'watchArchiveProgress', 'watchImportProgress'],
  './trash': ['listTrash', 'purgeTrashEntry', 'restoreTrash', 'trashSelected'],
  './directoryBackgroundRefresh': [],
};
for (const [name, exports] of Object.entries(device)) {
  stubs[name] = exports.map((each) => `export const ${each} = (...args) => globalThis.fake.call('${each}', args);`).join('\n')
    + (name === './directoryBackgroundRefresh' ? 'export const directoryBackgroundRefresh = { cancel() {} };' : '');
}
registerHooks({
  resolve(specifier, context, next) {
    if (specifier in stubs) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]), shortCircuit: true };
    if (/^\.\.?\//.test(specifier) && !/\.[a-z]+$/.test(specifier)) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});
// The variable points the same tests at an earlier version of the hook.
const { useLibraryFileActions } = await import(process.env.TIDYIN_ACTIONS_MODULE ?? '../src/useLibraryFileActions.ts');

function renderHook(run) {
  const slots = [];
  let index = 0, dirty = true, value, effects = [];
  globalThis.hooks = {
    state(initial) {
      const at = index++;
      if (!(at in slots)) slots[at] = { value: typeof initial === 'function' ? initial() : initial };
      return [slots[at].value, (next) => {
        const result = typeof next === 'function' ? next(slots[at].value) : next;
        if (!Object.is(result, slots[at].value)) { slots[at].value = result; dirty = true; }
      }];
    },
    ref(initial) { const at = index++; return (slots[at] ??= { current: initial }); },
    effect(start, deps) {
      const at = index++;
      const before = slots[at];
      if (before && deps?.every((each, i) => Object.is(each, before.deps[i]))) return;
      effects.push(() => { before?.stop?.(); slots[at] = { deps, stop: start() }; });
    },
  };
  return () => {
    while (dirty) {
      dirty = false; index = 0; effects = [];
      value = run();
      effects.forEach((start) => start());
    }
    return value;
  };
}

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done)); };
const formatted = ['partialAddFailed', 'importProgress', 'originalRemovalResult', 'compressProgress', 'extractProgress'];
const text = new Proxy({}, { get: (_target, key) => formatted.includes(key) ? (...args) => `${key}:${args.join(',')}` : key });
const listing = (entries = []) => ({ status: 'complete', rootId: 'root', label: 'Root', entries });
const file = (name, kind = 'photo') => ({ rootId: 'root', path: [], name, kind, expectedIdentity: 'id-' + name });

async function library(t, { native = {}, path = [], restoring = [], entries = [] } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const log = [];
  const note = (name) => (...args) => log.push([name, ...args]);
  const answers = {
    readSetting: async () => false, saveSetting: async () => {}, reportDiagnostic: () => {}, reportException: () => {},
    readAndIndex: async () => ({ listing: listing(), indexed: true, recoveryPending: false }),
    beginWork: async () => 'work', endWork: async () => {}, updateWork: () => {}, adTrigger: async () => {},
    releaseImportSources: () => {}, watchArchiveProgress: () => ({ remove() {} }), watchImportProgress: () => ({ remove() {} }),
    cancelArchive: () => {}, cancelImport: () => {}, isNetworkRoot: async () => false,
    keepsNoTrash: (...args) => answers.isNetworkRoot(...args),
    isSharedRoot: () => false,
    createIndexedFolder: async () => 'committed', moveIndexedFiles: async () => ({ committed: 1, blocked: 0 }),
    trashSelected: async () => 'committed', purgeTrashEntry: async () => true, listTrash: async () => [],
    restoreTrash: async () => 'committed', createZipFile: async () => 'committed', extractZipFile: async () => 'committed',
    importPickedFile: async () => 'committed', removeImportedOriginal: async () => true, ...native,
  };
  globalThis.fake = {
    dialogs: [],
    call(name, args) {
      log.push([name, ...args]);
      assert.ok(answers[name], 'unexpected device call ' + name);
      return answers[name](...args);
    },
  };
  const inFlight = { current: false };
  const db = {
    getFirstAsync: async (sql, ...args) => sql.includes('FROM trash')
      ? { id: 'held-' + args[1] } : { id: 'item-' + args[1], identity: 'id-' + args[1] },
  };
  const hook = renderHook(() => useLibraryFileActions({
    db, text, path, listing: listing(entries), indexed: true, restoringTrash: restoring,
    clearRestoringTrash: note('clearRestoringTrash'), inFlight, selected: null,
    selection: (item) => item, setSelected: note('setSelected'), setMoving: note('setMoving'), setListing: note('setListing'),
    setIndexed: note('setIndexed'), setRecoveryPending: note('setRecoveryPending'), setLoading: note('setLoading'),
    setNotice: note('setNotice'), succeed: note('succeed'), onRefreshed: note('onRefreshed'), onCreated: note('onCreated'),
    setLeavingPaths: note('setLeavingPaths'),
  }));
  hook();
  await settle();
  const of = (name) => log.filter(([each]) => each === name).map(([, ...args]) => args);
  return {
    log, of, inFlight,
    get actions() { return hook(); },
    notices: () => of('setNotice').map(([value]) => value).filter(Boolean),
    order: (...names) => log.map(([name]) => name).filter((name) => names.includes(name)),
    async answer(button, value) {
      const dialog = globalThis.fake.dialogs.at(-1);
      dialog.buttons.find((each) => each.text === button).onPress(value);
      await settle();
    },
  };
}

async function remove(view, items) {
  view.actions.requestTrash(items);
  await settle();
  await view.actions.confirmTrashConfirmation();
  await settle();
}

test('delete: hides the entries before the move, refreshes, then reports success', async (t) => {
  const view = await library(t);
  await remove(view, [file('a'), file('b')]);
  // Shown again only after the refreshed list is in place, or deleted entries would flash back.
  assert.deepEqual(view.order('setLeavingPaths', 'trashSelected', 'setListing', 'succeed'),
    ['setLeavingPaths', 'trashSelected', 'setListing', 'succeed', 'setLeavingPaths']);
  assert.deepEqual([...view.of('setLeavingPaths')[0][0]], ['a', 'b']);
  assert.equal(view.of('purgeTrashEntry').length, 0);
  assert.equal(view.inFlight.current, false);
  assert.deepEqual(view.notices(), []);
});

test('delete: on a network folder, or when asked to, also removes for good', async (t) => {
  const view = await library(t, { native: { isNetworkRoot: async () => true } });
  await remove(view, [file('a')]);
  assert.equal(view.of('purgeTrashEntry').length, 1);
  assert.equal(view.of('succeed').length, 1);
});

test('delete: keeps the entries and says so when it cannot', async (t) => {
  for (const moved of ['blocked', 'pending']) {
    await t.test(moved, async (each) => {
      const view = await library(each, { native: { trashSelected: async () => moved } });
      await remove(view, [file('a')]);
      assert.deepEqual(view.notices(), ['trashBlocked']);
      assert.equal(view.of('succeed').length, 0);
      assert.equal(view.of('setLeavingPaths').at(-1)[0], null);
      assert.equal(view.inFlight.current, false);
    });
  }
});

test('delete: says so when removing for good fails, after showing the new list', async (t) => {
  const view = await library(t, { native: { isNetworkRoot: async () => true, purgeTrashEntry: async () => false } });
  await remove(view, [file('a'), file('b')]);
  assert.equal(view.of('purgeTrashEntry').length, 2);
  assert.equal(view.of('setListing').length, 1);
  assert.deepEqual(view.notices(), ['purgeFailed']);
  assert.equal(view.inFlight.current, false);
});

test('delete: the screen is free while entries are still being removed for good', async (t) => {
  let finish;
  const slow = new Promise((done) => { finish = done; });
  const view = await library(t, { native: { isNetworkRoot: async () => true, purgeTrashEntry: () => slow } });
  await remove(view, [file('a')]);
  assert.equal(view.inFlight.current, false);
  assert.equal(view.of('setLoading').at(-1)[0], false);
  assert.equal(view.of('setLeavingPaths').at(-1)[0], null);
  assert.equal(view.of('setListing').length, 1);
  // Another delete may start meanwhile.
  await remove(view, [file('b')]);
  assert.equal(view.of('trashSelected').length, 2);
  finish(false);
  await settle();
  assert.equal(view.notices().at(-1), 'purgeFailed');
});

test('delete: a file that changed since it was listed is left alone', async (t) => {
  const view = await library(t);
  await remove(view, [{ ...file('a'), expectedIdentity: 'another' }]);
  assert.equal(view.of('trashSelected').length, 0);
  assert.deepEqual(view.notices(), ['trashBlocked']);
});

test('move: hides the entries first and reports success', async (t) => {
  const view = await library(t);
  view.actions.runChange([file('a')], undefined, ['out']);
  await settle();
  assert.deepEqual(view.order('setLeavingPaths', 'moveIndexedFiles', 'succeed', 'setListing'),
    ['setLeavingPaths', 'moveIndexedFiles', 'succeed', 'setListing', 'setLeavingPaths']);
  assert.deepEqual(view.of('moveIndexedFiles')[0].slice(2), [['out'], undefined]);
  assert.equal(view.inFlight.current, false);
});

test('move: partial, blocked and unfinished results are not successes', async (t) => {
  const cases = [
    [{ committed: 1, blocked: 2 }, ['skippedMove 2'], 1],
    [{ committed: 0, blocked: 1 }, ['renameBlocked'], 0],
    [{ pending: true }, ['renamePending'], 0],
  ];
  for (const [result, notices, refreshes] of cases) {
    await t.test(JSON.stringify(result), async (each) => {
      const view = await library(each, { native: { moveIndexedFiles: async () => result } });
      view.actions.runChange([file('a')], undefined, ['out']);
      await settle();
      assert.deepEqual(view.notices(), notices);
      assert.equal(view.of('succeed').length, 0);
      assert.equal(view.of('readAndIndex').length, refreshes);
    });
  }
});

test('rename: asks for the name, keeps the entry on screen and says nothing', async (t) => {
  const view = await library(t, { path: ['in'] });
  view.actions.requestRename({ ...file('a'), path: ['in'] });
  await view.answer('rename', 'b');
  assert.deepEqual(view.of('moveIndexedFiles')[0].slice(2), [['in'], 'b']);
  assert.equal(view.of('setLeavingPaths').filter(([paths]) => paths).length, 0);
  assert.equal(view.of('succeed').length, 0);
});

test('new folder: reports success, and only one operation runs at a time', async (t) => {
  let finish;
  const view = await library(t, { native: { createIndexedFolder: () => new Promise((done) => { finish = done; }) } });
  view.actions.requestFolder();
  await view.answer('createFolder', 'new');
  view.actions.runChange([file('a')], undefined, ['out']);
  await settle();
  assert.equal(view.of('moveIndexedFiles').length, 0);
  finish('committed');
  await settle();
  assert.equal(view.of('succeed').length, 1);
  assert.equal(view.inFlight.current, false);
});

test('restore: success only when every chosen entry came back', async (t) => {
  for (const [second, successes, notices] of [['committed', 1, []], ['blocked', 0, ['restoreFailed']]]) {
    await t.test(second, async (each) => {
      let count = 0;
      const view = await library(each, { restoring: ['x', 'y'], native: {
        listTrash: async () => [{ id: 'x' }, { id: 'y' }],
        restoreTrash: async () => count++ ? second : 'committed',
      } });
      view.actions.restoreHere();
      await settle();
      assert.equal(view.of('succeed').length, successes);
      assert.deepEqual(view.notices(), notices);
      assert.equal(view.of('clearRestoringTrash').length, 1);
    });
  }
});

test('import: shows progress, then success that passes by itself', async (t) => {
  let finish;
  const view = await library(t, { native: { importPickedFile: () => new Promise((done) => { finish = done; }) } });
  const running = view.actions.importFiles(async () => [{ id: '1' }, { id: '2' }]);
  await settle();
  assert.equal(view.actions.task.kind, 'running');
  assert.equal(view.actions.task.label, 'taskImporting');
  assert.deepEqual(view.of('adTrigger'), [['import']]);
  // Half of the first of two files is a quarter of the whole.
  view.of('watchImportProgress')[0][0]({ id: '1', copied: 1, total: 2 });
  assert.equal(view.actions.task.percent, 25);
  finish('committed');
  await settle();
  finish('committed');
  await running;
  await settle();
  assert.equal(view.actions.task.kind, 'done');
  assert.equal(view.inFlight.current, false);
  t.mock.timers.tick(2000);
  assert.equal(view.actions.task, undefined);
});

test('import: a partly failed one stays until closed', async (t) => {
  let count = 0;
  const view = await library(t, { native: { importPickedFile: async () => count++ ? 'unavailable' : 'committed' } });
  await view.actions.importFiles(async () => [{ id: '1' }, { id: '2' }]);
  await settle();
  const { task } = view.actions;
  assert.equal(task.kind, 'failed');
  assert.equal(task.failure.title, 'partialAddFailed:2,1');
  t.mock.timers.tick(5000);
  assert.equal(view.actions.task.kind, 'failed');
  view.actions.task.failure.dismiss();
  assert.equal(view.actions.task, undefined);
});

test('import from Files: offers to delete the originals and reports it', async (t) => {
  const view = await library(t, { native: {
    importPickedFile: async (_db, _root, _path, picked, _signal, batch) => { batch.push({ token: picked.id }); return 'committed'; },
  } });
  await view.actions.importFiles(async () => [{ id: '1' }], false, true);
  await settle();
  t.mock.timers.tick(5000);
  const offer = view.actions.task.actions.find(({ label }) => label === 'removeOriginal');
  offer.onPress();
  await view.answer('removeOriginal');
  assert.equal(view.of('removeImportedOriginal').length, 1);
  assert.equal(view.actions.task.title, 'originalRemovalResult:1,1');
});

test('compress: makes the archive, retires the sources and points out the new file', async (t) => {
  const view = await library(t);
  view.actions.requestZip([file('a')]);
  // The user is told beforehand that the originals go.
  assert.equal(globalThis.fake.dialogs.at(-1).message, 'compressRemovesSources');
  await view.answer('compress', 'pack');
  assert.deepEqual(view.order('createZipFile', 'trashSelected'), ['createZipFile', 'trashSelected']);
  assert.deepEqual(view.of('adTrigger'), [['compress']]);
  assert.deepEqual(view.of('onCreated'), [[[], 'pack.zip']]);
  assert.equal(view.of('trashSelected').length, 1);
  assert.equal(view.actions.task.kind, 'done');
  assert.equal(view.inFlight.current, false);
});

test('compress: a failure says why and leaves the sources', async (t) => {
  const view = await library(t, { native: { createZipFile: async () => 'unavailable' } });
  view.actions.requestZip([file('a')]);
  await view.answer('compress', 'pack');
  assert.equal(view.of('trashSelected').length, 0);
  assert.equal(view.actions.task.failure.title, 'compressFailed');
});

test('extract: unpacks a zip and retires it', async (t) => {
  const zip = { name: 'a.zip', kind: 'archive', stableIdentity: 'id-a.zip' };
  const view = await library(t, { entries: [zip] });
  view.actions.requestExtract({ ...file('a.zip', 'archive') });
  await settle();
  assert.equal(view.of('extractZipFile').length, 1);
  assert.deepEqual(view.of('adTrigger'), [['extract']]);
  assert.equal(view.of('trashSelected').length, 1);
  assert.equal(view.actions.task.kind, 'done');
});

test('selection: a second press takes the entry out again', async (t) => {
  const view = await library(t);
  view.actions.toggleSelection(file('a'));
  const [[change]] = view.of('setSelected');
  assert.equal(change(null).length, 1);
  assert.equal(change([file('a')]).length, 0);
});

test('the permanent-delete choice is read once and saved when changed', async (t) => {
  const view = await library(t, { native: { readSetting: async () => true } });
  assert.equal(view.actions.permanentDelete, true);
  assert.equal(view.actions.deletePreferenceReady, true);
  await view.actions.updatePermanentDelete(false);
  assert.equal(view.actions.permanentDelete, false);
  assert.deepEqual(view.of('saveSetting')[0].slice(1), ['permanentDeleteOnDelete', false]);
});
