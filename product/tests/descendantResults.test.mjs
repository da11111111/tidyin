// Runs the real results hook while it shows the files below a folder. Only React's state keeping and
// the modules that read the database are replaced.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const stubs = {
  react: `export const useState = (value) => globalThis.hooks.state(value);
    export const useRef = (value) => globalThis.hooks.ref(value);
    export const useEffect = (run, deps) => globalThis.hooks.effect(run, deps);
    export const useMemo = (run) => run();`,
  './diagnostics': `export const reportException = (...args) => { throw args[2]; }; export const reportDiagnostic = () => {};`,
  './directorySnapshot': `export const readIndexedDirectory = (db, root, path) => globalThis.indexed(path);`,
  './libraryViewSettings': `export const defaultLibraryView = { filter: 'all', order: { field: 'name', descending: false, foldersFirst: false } };
    export const readLibraryView = async () => defaultLibraryView; export const saveLibraryView = async () => {};`,
  './searchFolders': `export const searchIndexedBelow = async () => [];`,
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier in stubs) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]), shortCircuit: true };
    if (/^\.\.?\//.test(specifier) && !/\.[a-z]+$/.test(specifier)) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});
const { useLibraryResults } = await import('../src/useLibraryResults.ts');

function renderHook(run) {
  const slots = [];
  let index = 0, dirty = true, value, effects = [];
  const seen = [];
  const render = () => {
    while (dirty) {
      dirty = false; index = 0; effects = [];
      value = run();
      seen.push(value);
      effects.forEach((start) => start());
    }
    return value;
  };
  globalThis.hooks = {
    state(initial) {
      const at = index++;
      if (!(at in slots)) slots[at] = { value: typeof initial === 'function' ? initial() : initial };
      return [slots[at].value, (next) => {
        const result = typeof next === 'function' ? next(slots[at].value) : next;
        if (!Object.is(result, slots[at].value)) { slots[at].value = result; dirty = true; queueMicrotask(render); }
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
  return { render, seen };
}
const settle = async () => { for (let i = 0; i < 50; i++) await new Promise((done) => setImmediate(done)); };
const listing = (entries) => ({ status: 'complete', rootId: 'root', label: 'R', entries });

test('the files below a folder all arrive, in order, while the screen is not redrawn for every batch', async () => {
  // 100 folders of 64 files: one batch each.
  const names = Array.from({ length: 100 }, (_, i) => 'd' + String(i).padStart(3, '0'));
  globalThis.indexed = async () => listing(Array.from({ length: 64 }, (_, i) => ({ name: 'f' + i, kind: 'photo', stableIdentity: null })));
  const source = listing(names.map((name) => ({ name, kind: 'folder', stableIdentity: null })));
  const path = ['top'];
  const db = {};
  const hook = renderHook(() => useLibraryResults({ db, path, listing: source, indexed: true, leavingPaths: null }));
  hook.render().setShowDescendants(true);
  await settle();
  const last = hook.seen.at(-1);
  assert.equal(last.expanding, false);
  assert.equal(last.files.length, 6400);
  assert.deepEqual(last.files[0].parentPath, ['top', 'd000']);
  assert.deepEqual(last.files.at(-1).parentPath, ['top', 'd099']);
  // Something is shown before everything has been read.
  assert.ok(hook.seen.some((each) => each.files.length > 0 && each.files.length < 6400));
  assert.ok(hook.seen.length < 30, `drawn ${hook.seen.length} times`);
});
