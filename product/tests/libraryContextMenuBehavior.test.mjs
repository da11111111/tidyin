// Runs the real long-press hook through press, recognition and dismissal. Only React's state
// keeping, the animation driver and the overlay window are replaced, so these hold while the
// code is rearranged.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const stubs = {
  react: `export const useState = (value) => globalThis.hooks.state(value);
    export const useRef = (value) => globalThis.hooks.ref(value);
    export const useId = () => 'menu-1';
    export const useEffect = (run, deps) => globalThis.hooks.effect(run, deps);
    export const useCallback = (run, deps) => globalThis.hooks.callback(run, deps);`,
  'react-native': `class Value {
      constructor(value) { this.value = value; }
      setValue(value) { this.value = value; }
      stopAnimation() {}
    }
    export const Animated = { Value, add: () => ({}), multiply: () => ({}),
      timing: (node, { toValue }) => ({ start(done) { node.value = toValue; done?.({ finished: true }); } }) };
    export const Easing = { inOut: (e) => e, out: (e) => e, cubic: (t) => t };
    export const Platform = { OS: 'ios' };`,
  './LibraryContextOverlay': 'export const useLibraryContextOverlay = () => globalThis.fake.overlay;',
  './libraryInteractionTrace': `export const traceLibraryEvent = () => {};
    export const traceLibraryButton = () => {};
    export const beginLibraryInterval = () => () => {};
    export const libraryTraceAction = {};`,
  './directoryBackgroundRefresh': 'export const directoryBackgroundRefresh = { cancel() {} };',
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier in stubs) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]), shortCircuit: true };
    if (/^\.\.?\//.test(specifier) && !/\.[a-z]+$/.test(specifier)) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});
const { useLibraryContextMenu } = await import('../src/useLibraryContextMenu.ts');
const { createPendingLibraryPress } = await import('../src/pendingLibraryPress.ts');

const same = (a, b) => !!a && !!b && a.length === b.length && a.every((each, i) => Object.is(each, b[i]));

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
    callback(each, deps) {
      const at = index++;
      if (!same(slots[at]?.deps, deps)) slots[at] = { deps, each };
      return slots[at].each;
    },
    effect(start, deps) {
      const at = index++;
      if (same(slots[at]?.deps, deps)) return;
      const before = slots[at];
      effects.push(() => { before?.stop?.(); slots[at] = { deps, stop: start() }; });
    },
  };
  return () => {
    do {
      dirty = false; index = 0; effects = [];
      value = run();
      effects.forEach((start) => start());
    } while (dirty);
    return value;
  };
}

function setup(t) {
  let clock = 1000;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(performance, 'now', () => clock);
  globalThis.requestAnimationFrame = (run) => run();
  const seen = { overlay: null, locked: false, ran: [] };
  globalThis.fake = { overlay: {
    present: (next) => { seen.overlay = { ...next }; },
    update: (id, patch) => { if (seen.overlay?.id === id) Object.assign(seen.overlay, patch); },
    dismiss: (id) => { if (seen.overlay?.id === id) seen.overlay = null; },
    cancel: () => seen.overlay?.onCancel(),
  } };
  const target = { measureInWindow: (done) => done(20, 100, 120, 120) };
  const viewport = { measureInWindow: (done) => done(0, 50, 390, 700) };
  const revision = { current: 1 };
  const pendingPresses = createPendingLibraryPress();
  const options = {
    loading: false, selected: false, listingStatus: 'complete', width: 390, windowHeight: 844, reduceMotion: false,
    listViewportRef: { current: viewport }, listGeometryRevision: revision, previewIndex: 3, previewRadius: 2,
    pendingPresses, actions: [{ id: 'select', title: 's', symbol: 'x' }], dark: false,
    colors: { border: '', text: '' }, cancelLabel: 'c', executeAction: (id) => seen.ran.push(id),
    setContextMenuOpen: (owner, open) => { seen.locked = open; },
  };
  const render = renderHook(() => useLibraryContextMenu(options));
  const menu = () => { const value = render(); value.entryRef.current = target; return value; };
  menu();
  const touch = { pageX: 10, pageY: 10 };
  return {
    seen, revision, pendingPresses, menu, touch,
    press(event = touch) { const nativeEvent = event; menu().onPressIn({ nativeEvent }); seen.overlay?.onReady(); menu(); return nativeEvent; },
    wait(ms) { clock += ms; t.mock.timers.tick(ms); menu(); },
    progress: () => seen.overlay?.values.progress.value,
  };
}

test('a touch prepares the menu without showing or locking anything', (t) => {
  const s = setup(t);
  s.press();
  assert.equal(s.seen.overlay.interactive, false);
  assert.equal(s.progress(), 0);
  assert.equal(s.seen.locked, false);
});

test('a recognized long press lifts the item, opens the menu and locks the list', (t) => {
  const s = setup(t);
  const nativeEvent = s.press();
  s.wait(400);
  s.menu().onContextLongPress({ nativeEvent });
  s.menu();
  assert.equal(s.seen.overlay.interactive, true);
  assert.equal(s.progress(), 1);
  assert.equal(s.seen.locked, true);
  s.menu().onPressOut();
  s.menu();
  assert.equal(s.seen.overlay.interactive, true);
});

test('dismissing the menu puts the item back and releases the list', (t) => {
  const s = setup(t);
  const nativeEvent = s.press();
  s.wait(400);
  s.menu().onContextLongPress({ nativeEvent });
  s.menu().onPressOut();
  s.seen.overlay.onCancel();
  s.menu();
  assert.equal(s.seen.overlay, null);
  assert.equal(s.seen.locked, false);
});

test('a chosen action closes the menu and runs once', (t) => {
  const s = setup(t);
  const nativeEvent = s.press();
  s.wait(400);
  s.menu().onContextLongPress({ nativeEvent });
  s.menu();
  s.seen.overlay.onAction('select');
  s.menu();
  assert.deepEqual(s.seen.ran, ['select']);
  assert.equal(s.seen.overlay, null);
});

test('a tap opens the item and leaves no menu behind', (t) => {
  const s = setup(t);
  s.press();
  s.wait(100);
  s.menu().onPressOut();
  let opened = false;
  s.menu().runPressAction(() => { opened = true; });
  assert.equal(opened, true);
  assert.equal(s.seen.overlay, null);
  assert.equal(s.seen.locked, false);
});

test('a finger that starts moving gets no menu and opens nothing', (t) => {
  const s = setup(t);
  s.press();
  s.wait(300);
  s.menu().onPressMove({ nativeEvent: { pageX: 10, pageY: 40 } });
  s.menu();
  assert.equal(s.seen.overlay, null);
  let opened = false;
  s.menu().runPressAction(() => { opened = true; });
  assert.equal(opened, false);
});

test('the list scrolling under a waiting press cancels it', (t) => {
  const s = setup(t);
  s.press();
  s.pendingPresses.cancelPending();
  s.menu();
  assert.equal(s.seen.overlay, null);
});

test('a list that was laid out again between touch and recognition still opens the menu', (t) => {
  const s = setup(t);
  const nativeEvent = s.press();
  s.wait(400);
  s.revision.current = 2;
  s.menu().onContextLongPress({ nativeEvent });
  s.menu();
  assert.equal(s.seen.overlay.interactive, true);
  assert.equal(s.progress(), 1);
});

test('the item hides its picture only while the copy over the screen is moving', (t) => {
  const s = setup(t);
  const nativeEvent = s.press();
  assert.deepEqual([s.menu().presented, s.menu().lifted], [true, false]);
  s.wait(400);
  s.menu().onContextLongPress({ nativeEvent });
  assert.deepEqual([s.menu().presented, s.menu().lifted], [true, true]);
  s.menu().onPressOut();
  s.seen.overlay.onCancel();
  assert.deepEqual([s.menu().presented, s.menu().lifted], [false, false]);
});
