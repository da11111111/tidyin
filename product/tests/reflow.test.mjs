import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// useLeaving runs here against a few lines standing in for React.
const slots = [];
let cursor = 0;
const effects = [];
globalThis.fakeReact = {
  useState(initial) {
    const at = cursor++;
    if (!(at in slots)) slots[at] = { value: initial };
    return [slots[at].value, (next) => { slots[at].value = next; }];
  },
  useEffect(run, deps) {
    const at = cursor++;
    const before = slots[at];
    if (before && deps.every((value, index) => Object.is(value, before.deps[index]))) return;
    slots[at] = { deps, cleanup: before?.cleanup };
    effects.push(() => { slots[at].cleanup?.(); slots[at].cleanup = run(); });
  },
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react') {
      return { shortCircuit: true, url: 'data:text/javascript,export const useState = (v) => globalThis.fakeReact.useState(v); export const useEffect = (f, d) => globalThis.fakeReact.useEffect(f, d);' };
    }
    return next(specifier, context);
  },
});
const { createReflow, slotOffset, useLeaving: leaving_, leaveDuration } = await import('../src/reflow.ts');

const render = (...args) => {
  cursor = 0;
  const result = leaving_(...args);
  effects.splice(0).forEach((run) => run());
  return result;
};
const wait = () => new Promise((resolve) => setTimeout(resolve, leaveDuration + 30));

test('the offset leads from the old place in the grid to the new one', () => {
  assert.deepEqual(slotOffset(4, 1, 3, 100, 120), { x: 0, y: 120 });
  assert.deepEqual(slotOffset(3, 2, 3, 100, 120), { x: -200, y: 120 });
  assert.deepEqual(slotOffset(2, 1, 1, 300, 50), { x: 0, y: 50 });
});

test('an entry slides only just after something left, and not across a column change', () => {
  let time = 0;
  const reflow = createReflow(() => time);
  assert.equal(reflow.place('a', 4, 3), null);
  reflow.measure('a', 100, 120);
  // Sorting or searching moves entries too; nothing armed it.
  time = 5000;
  assert.equal(reflow.place('a', 1, 3), null);
  reflow.arm();
  assert.deepEqual(reflow.place('a', 0, 3), { x: 100, y: 0 });
  assert.equal(reflow.place('a', 1, 2), null);
  time += 2000;
  assert.equal(reflow.place('a', 0, 2), null);
});

test('leaving entries stay until they have shrunk, then leave; failure brings them back at once', async () => {
  const reflow = createReflow();
  const leaving = new Set(['a']);
  assert.deepEqual(render(null, false, reflow), { hidden: null, fading: null });
  assert.deepEqual(render(leaving, false, reflow), { hidden: null, fading: leaving });
  await wait();
  assert.deepEqual(render(leaving, false, reflow), { hidden: leaving, fading: null });
  assert.deepEqual(render(null, false, reflow), { hidden: null, fading: null });
  // The next change shrinks again rather than hiding at once.
  const next = new Set(['b']);
  assert.deepEqual(render(next, false, reflow), { hidden: null, fading: next });
  render(null, false, reflow);
});

test('entries that leave while others are leaving do not bring those back', async () => {
  const reflow = createReflow();
  render(new Set(['a']), false, reflow);
  await wait();
  const both = new Set(['a', 'b']);
  assert.deepEqual(render(both, false, reflow), { hidden: new Set(['a']), fading: both });
  await wait();
  assert.deepEqual(render(both, false, reflow), { hidden: both, fading: null });
  // The first is done. The second stays away.
  render(new Set(['b']), false, reflow);
  assert.deepEqual(render(new Set(['b']), false, reflow), { hidden: new Set(['b']), fading: null });
  // The same entry, back and deleted again, shrinks again.
  render(null, false, reflow); render(null, false, reflow);
  const again = new Set(['a']);
  assert.deepEqual(render(again, false, reflow), { hidden: null, fading: again });
  render(null, false, reflow);
});

test('with reduced motion entries leave at once', () => {
  const leaving = new Set(['a']);
  assert.deepEqual(render(leaving, true, createReflow()), { hidden: leaving, fading: null });
});
