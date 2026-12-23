import assert from 'node:assert/strict';
import test from 'node:test';
import { createLibraryScrollCoordinator } from '../src/libraryScrollCoordinator.ts';
import { createDirectoryDisplayRestoration } from '../src/directoryDisplayRestoration.ts';

test('multiple menu owners keep native momentum at the original offset until all close', () => {
  const scroll = createLibraryScrollCoordinator();
  const first = Symbol('first'), second = Symbol('second');
  scroll.scroll(['archive'], 120);
  assert.deepEqual(scroll.setMenuOwner(first, true), { owners: new Set([first]), firstLock: true, lockedOffset: 120 });
  assert.equal(scroll.setMenuOwner(first, true), null);
  assert.equal(scroll.setMenuOwner(second, true).firstLock, false);
  assert.equal(scroll.scroll(['archive'], 148), 120);
  assert.equal(scroll.scroll(['archive'], 120.4), null);
  scroll.setMenuOwner(first, false);
  assert.equal(scroll.lockedOffset, 120);
  assert.equal(scroll.scroll(['archive'], 100), 120);
  scroll.setMenuOwner(second, false);
  assert.equal(scroll.lockedOffset, null);
  assert.equal(scroll.scroll(['archive'], 180), null);
  scroll.queuePosition(['archive']);
  assert.equal(scroll.pendingRestore.offset, 180);
});

test('restoration does not overwrite saved offsets with intermediate native events', () => {
  const scroll = createLibraryScrollCoordinator();
  scroll.scroll(['parent'], 250);
  scroll.scroll(['parent', 'child'], 40);
  scroll.queuePosition(['parent']);
  scroll.scroll(['parent'], 0);
  assert.equal(scroll.pendingRestore.offset, 250);
  scroll.finishRestore(scroll.pendingRestore);
  scroll.scroll(['parent'], 250);
  scroll.queuePosition(['parent', 'child']);
  assert.equal(scroll.pendingRestore.offset, 40);
  scroll.finishRestore(scroll.pendingRestore);
  scroll.clearPositions();
  scroll.queuePosition(['parent']);
  assert.equal(scroll.pendingRestore.offset, 0);
});

test('geometry revisions change only when layout or unlocked scroll changes', () => {
  const scroll = createLibraryScrollCoordinator();
  scroll.updateLayout('0,0,100,200');
  scroll.updateLayout('0,0,100,200');
  scroll.scroll([], 50);
  scroll.scroll([], 50);
  assert.equal(scroll.geometryRevision.current, 2);
  const owner = Symbol();
  scroll.setMenuOwner(owner, true);
  scroll.scroll([], 80);
  assert.equal(scroll.geometryRevision.current, 2);
  scroll.setMenuOwner(owner, false);
  scroll.scroll([], 80);
  assert.equal(scroll.geometryRevision.current, 3);
});

test('an old animation frame cannot clear a newer restoration request', () => {
  const scroll = createLibraryScrollCoordinator();
  scroll.scroll(['first'], 120);
  scroll.scroll(['second'], 240);
  scroll.queuePosition(['first']);
  const first = scroll.pendingRestore;
  scroll.queuePosition(['second']);
  const second = scroll.pendingRestore;
  assert.equal(scroll.isPendingRestore(first), false);
  assert.equal(scroll.finishRestore(first), false);
  assert.equal(scroll.pendingRestore, second);
  assert.equal(scroll.isPendingRestore(second), true);
  assert.equal(scroll.finishRestore(second), true);
  assert.equal(scroll.pendingRestore, null);
});

test('clearing positions invalidates a pending restoration from the previous root', () => {
  const scroll = createLibraryScrollCoordinator();
  scroll.scroll(['old'], 70);
  scroll.queuePosition(['old']);
  const previous = scroll.pendingRestore;
  scroll.clearPositions();
  assert.equal(scroll.isPendingRestore(previous), false);
  assert.equal(scroll.finishRestore(previous), false);
  scroll.queuePosition(['new']);
  assert.equal(scroll.pendingRestore.offset, 0);
});

test('early listing restores once before native events and never overrides subsequent scrolling', () => {
  const scroll = createLibraryScrollCoordinator();
  scroll.scroll(['album'], 180);
  let requests = 0;
  const restoration = createDirectoryDisplayRestoration(() => { requests++; scroll.queuePosition(['album']); });
  assert.equal(restoration.queueOnce(), true);
  scroll.scroll(['album'], 0);
  assert.equal(scroll.pendingRestore.offset, 180);
  scroll.finishRestore(scroll.pendingRestore);
  scroll.scroll(['album'], 260);
  assert.equal(restoration.queueOnce(), false);
  assert.equal(scroll.pendingRestore, null);
  assert.equal(requests, 1);
  scroll.queuePosition(['album']);
  assert.equal(scroll.pendingRestore.offset, 260);
});

test('a cached read without early listing still queues restoration on completion', () => {
  const scroll = createLibraryScrollCoordinator();
  scroll.scroll(['album'], 90);
  const restoration = createDirectoryDisplayRestoration(() => scroll.queuePosition(['album']));
  assert.equal(restoration.queueOnce(), true);
  assert.equal(scroll.pendingRestore.offset, 90);
});
test('a menu never scrolls a rebuilt list back to the old list position', () => {
  const scroll = createLibraryScrollCoordinator();
  scroll.scroll(['a'], 6000);
  scroll.resetPosition();
  const owner = Symbol('menu');
  assert.equal(scroll.setMenuOwner(owner, true).lockedOffset, null);
  assert.equal(scroll.scroll(['a'], 1190), null);
  scroll.setMenuOwner(owner, false);
  // A drag end reports the position even when no scroll event arrived.
  scroll.settle(['a'], 1190);
  assert.equal(scroll.setMenuOwner(owner, true).lockedOffset, 1190);
});

test('a drag drops a restoration still waiting, and the new position is kept', () => {
  const scroll = createLibraryScrollCoordinator();
  scroll.scroll(['album'], 200);
  scroll.queuePosition(['album']);
  const waiting = scroll.pendingRestore;
  scroll.cancelRestore();
  assert.equal(scroll.isPendingRestore(waiting), false);
  scroll.scroll(['album'], 420);
  scroll.queuePosition(['album']);
  assert.equal(scroll.pendingRestore.offset, 420);
});

test('a menu opened right after a position was restored holds that position, not the one before it', () => {
  const scroll = createLibraryScrollCoordinator();
  scroll.scroll(['a'], 3910);
  // Into a folder, which starts at its top, and back.
  scroll.scroll(['a', 'b'], 0);
  scroll.queuePosition(['a']);
  const request = scroll.pendingRestore;
  // The list is moved there, and reports no scroll event of its own.
  scroll.restored(request);
  assert.equal(scroll.setMenuOwner(Symbol('menu'), true).lockedOffset, 3910);
});
