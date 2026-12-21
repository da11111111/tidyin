import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { lockedScrollCorrection, updateContextMenuOwners } from '../src/contextMenuScrollLock.ts';

const screen = readFileSync(new URL('../app/index.tsx', import.meta.url), 'utf8');
const entry = readFileSync(new URL('../src/useLibraryContextMenu.ts', import.meta.url), 'utf8');
const hook = readFileSync(new URL('../src/useLibraryListScroll.ts', import.meta.url), 'utf8');
const scroll = readFileSync(new URL('../src/libraryScrollCoordinator.ts', import.meta.url), 'utf8');

test('scroll remains locked until every open menu releases its own lock', () => {
  const first = Symbol('first');
  const second = Symbol('second');
  const empty = new Set();
  assert.equal(updateContextMenuOwners(empty, first, false), empty);
  const one = updateContextMenuOwners(empty, first, true);
  assert.equal(updateContextMenuOwners(one, first, true), one);
  const two = updateContextMenuOwners(one, second, true);
  const remaining = updateContextMenuOwners(two, first, false);
  assert.deepEqual([...remaining], [second]);
  assert.equal(updateContextMenuOwners(remaining, second, false).size, 0);
  assert.equal(empty.size, 0);
});

test('corrects delayed native momentum without changing the locked offset', () => {
  assert.equal(lockedScrollCorrection(120, null), null);
  assert.equal(lockedScrollCorrection(120, 120), null);
  assert.equal(lockedScrollCorrection(120.4, 120), null);
  assert.equal(lockedScrollCorrection(145, 120), 120);
  assert.equal(lockedScrollCorrection(-5, 0), 0);
});

test('the list connects menu ownership to native scroll correction and cleanup', () => {
  assert.match(screen, /scrollEnabled=\{!contextMenuOpen\}/);
  assert.match(screen, /!contextMenuOpen && !loading && listing\.status === 'complete'/);
  assert.match(hook, /const contextMenuOpen = menuOwners\.size > 0/);
  assert.match(hook, /change\.firstLock[\s\S]*?scrollToOffset\(\{ offset: change\.lockedOffset, animated: false \}\)/);
  assert.match(hook, /const correction = scroll\.scroll\(path, offset\)[\s\S]*?scrollToOffset\(\{ offset: correction, animated: false \}\)/);
  assert.match(scroll, /else if \(owners\.size === 0\) lockedOffset = null/);
  assert.match(entry, /setOwnMenuLock\(true\);[\s\S]*?overlay\.update\(overlayId, \{ interactive: true/);
  assert.match(entry, /const handleLongPress = \(event: GestureResponderEvent\) => \{[\s\S]*?setOwnMenuLock\(true\);\s*openContextMenu\(entryRef\.current, true\)/);
  assert.match(entry, /const resetOverlay = useCallback\([\s\S]*?setOwnMenuLock\(false\)/);
  assert.match(entry, /useEffect\(\(\) => \(\) => \{[\s\S]*?setOwnMenuLock\(false\)/);
  assert.match(entry, /previousWindow\.current = \{ width, height: windowHeight \};\s*resetOverlay\(\)/);
  assert.match(entry, /overlayPrepared\.current && \(listingStatus !== 'complete' \|\| moving \|\| selected \|\| loading\)/);
});
