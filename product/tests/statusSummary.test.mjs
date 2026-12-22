import assert from 'node:assert/strict';
import test from 'node:test';

import { combineStatus } from '../src/statusSummary.ts';

const failure = (title) => ({ key: title, title, detail: '', actions: [], dismiss() {} });
const running = { kind: 'running', label: 'a', percent: 1, title: 'a', detail: '', actions: [] };
const done = { kind: 'done', title: 'done', actions: [] };

test('a running task hides failures until it ends', () => {
  assert.equal(combineStatus(running, [failure('x')], true, 'done'), running);
});

test('failures come before success and are listed once each', () => {
  const card = combineStatus({ kind: 'failed', failure: failure('x') }, [failure('x'), failure('y')], true, 'done');
  assert.deepEqual(card.items.map((item) => item.title), ['x', 'y']);
  assert.equal(combineStatus(done, [failure('x')], false, 'done').kind, 'failed');
});

test('a plain success cannot be opened and nothing shows without news', () => {
  assert.deepEqual(combineStatus(undefined, [], true, 'done'), { kind: 'done', title: 'done', actions: [] });
  assert.equal(combineStatus(undefined, [], false, 'done'), undefined);
});
