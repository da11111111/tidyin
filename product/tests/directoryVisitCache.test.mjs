import assert from 'node:assert/strict';
import test from 'node:test';
import { createDirectoryVisitCache, matchesDirectoryVisit } from '../src/directoryVisitCache.ts';

const listing = (rootId = 'root') => ({
  listing: { status: 'complete', rootId, entries: [] },
  indexed: true, recoveryPending: false, cached: true,
});

test('only completed visits without pending recovery are reused, with bounded eviction', () => {
  const visits = createDirectoryVisitCache(2);
  visits.remember(['incomplete'], { ...listing(), listing: { status: 'incomplete' } }, 1);
  visits.remember(['recovering'], { ...listing(), recoveryPending: true }, 1);
  visits.remember(['a'], listing(), 1);
  visits.remember(['b'], listing(), 1);
  visits.remember(['a'], listing(), 2);
  visits.remember(['c'], listing(), 2);
  assert.equal(visits.get(['incomplete'], 1), undefined);
  assert.equal(visits.get(['recovering'], 1), undefined);
  assert.equal(visits.get(['b'], 1), undefined);
  assert.equal(visits.get(['a'], 2).generation, 2);
  assert.equal(visits.get(['c'], 2).generation, 2);
});

test('reconciliation removes stale subtrees while preserving unrelated visits', () => {
  const visits = createDirectoryVisitCache();
  visits.remember(['album'], listing(), 1);
  visits.remember(['album', 'child'], listing(), 1);
  visits.remember(['other'], listing('other-root'), 1);
  visits.reconcile((path, result) => {
    if (path.length > 1) return undefined;
    return path[0] === 'album' ? { ...result, cached: false } : result;
  });
  assert.equal(visits.get(['album'], 1).result.cached, false);
  assert.equal(visits.get(['album', 'child'], 1), undefined);
  assert.equal(visits.get(['other'], 1).result.listing.rootId, 'other-root');
  visits.clear();
  assert.equal(visits.get(['album'], 1), undefined);
});

test('display reuse checks stored folder identity without contacting the provider', () => {
  const visits = createDirectoryVisitCache();
  visits.remember(['album'], listing(), 3, 'folder-a');
  const visit = visits.get(['album'], 3);
  assert.equal(matchesDirectoryVisit(visit, { identity: 'folder-a' }), true);
  assert.equal(matchesDirectoryVisit(visit, { identity: 'folder-b' }), false);
  assert.equal(matchesDirectoryVisit(visit, null), false);
  visits.remember([], listing(), 3, null);
  assert.equal(matchesDirectoryVisit(visits.get([], 3), { identity: null }), true);
});
