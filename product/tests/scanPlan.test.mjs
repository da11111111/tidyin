import assert from 'node:assert/strict';
import test from 'node:test';

import { planDirectoryScan } from '../src/scanPlan.ts';

const photo = (name, stableIdentity = null) => ({ name, stableIdentity, kind: 'photo' });
const indexed = (id, entry, state = 'active') => ({ id, ...entry, state });

test('partial listings and duplicate child names emit no index changes', () => {
  const previous = [indexed('keep', photo('a.jpg', 'token'))];
  assert.deepEqual(planDirectoryScan(previous, [], false), { status: 'incomplete', reason: 'provider' });
  assert.deepEqual(planDirectoryScan(previous, [photo('a.jpg'), photo('a.jpg')], true),
    { status: 'incomplete', reason: 'invalid_listing' });
  assert.deepEqual(planDirectoryScan(previous, [photo('../a.jpg')], true),
    { status: 'incomplete', reason: 'invalid_listing' });
});

test('keeps a known photo ID on rename or renewed access', () => {
  const replacement = photo('renamed.jpg', 'stable');
  const result = planDirectoryScan([indexed('same', photo('old.jpg', 'stable'), 'inaccessible')], [replacement], true);
  assert.deepEqual(result, {
    status: 'complete',
    unchanged: [{ id: 'same', entry: replacement }],
    discovered: [],
    missing: [],
  });
});

test('does not inherit an old ID based on a matching path or duplicated provider identity', () => {
  const replacement = photo('same.jpg', 'new');
  const ambiguous = photo('unclear.jpg', 'duplicate');
  const previous = [
    indexed('replaced', photo('same.jpg', 'old')),
    indexed('first', photo('other.jpg', 'duplicate')),
    indexed('second', photo('also.jpg', 'duplicate'), 'missing_pending'),
    indexed('unstable', photo('unstable.jpg')),
  ];
  const result = planDirectoryScan(previous, [replacement, ambiguous, photo('unstable.jpg')], true);
  assert.deepEqual(result, {
    status: 'complete',
    unchanged: [],
    discovered: [replacement, ambiguous, photo('unstable.jpg')],
    missing: ['replaced', 'first', 'unstable'],
  });
});

test('a renamed folder stays the same folder', () => {
  const folder = { name: 'old', stableIdentity: 'stable-folder', kind: 'folder' };
  assert.deepEqual(
    planDirectoryScan([indexed('folder-id', folder)], [{ ...folder, name: 'renamed' }], true),
    { status: 'complete', unchanged: [{ id: 'folder-id', entry: { ...folder, name: 'renamed' } }], discovered: [], missing: [] },
  );
});
