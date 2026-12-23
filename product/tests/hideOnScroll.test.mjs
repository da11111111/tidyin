import assert from 'node:assert/strict';
import test from 'node:test';

import { rowLift, withinList } from '../src/hideOnScroll.ts';

const follow = (offsets, row = 58) => offsets.reduce(([lift, last], offset) =>
  [rowLift(lift, offset - last, offset, row), offset], [0, 0])[0];

test('the row goes up and comes back by as much as the list moves', () => {
  assert.equal(follow([20]), 20);
  assert.equal(follow([200]), 58);
  assert.equal(follow([200, 180]), 38);
  assert.equal(follow([200, 100]), 0);
  assert.equal(follow([200, 0]), 0);
});

test('the bounce past either end does not move the row', () => {
  assert.equal(withinList({ offset: -40, content: 2000, viewport: 600 }), 0);
  assert.equal(withinList({ offset: 1460, content: 2000, viewport: 600 }), 1400);
  assert.equal(withinList({ offset: 30, content: 400, viewport: 600 }), 0);
});
