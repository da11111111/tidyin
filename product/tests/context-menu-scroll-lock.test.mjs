import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { lockedScrollCorrection, updateContextMenuOwners } from '../src/contextMenuScrollLock.ts';

const screen = readFileSync(new URL('../app/index.tsx', import.meta.url), 'utf8');
const entry = readFileSync(new URL('../src/LibraryEntry.tsx', import.meta.url), 'utf8');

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

test('the list stops only while a menu is open and cancels momentum', () => {
  assert.match(screen, /const contextMenuOpen = menuOwners\.size > 0/);
  assert.match(screen, /scrollEnabled=\{!contextMenuOpen\}/);
  assert.match(screen, /!contextMenuOpen && !loading && listing\.status === 'complete'/);
  assert.match(screen, /lockedScrollY\.current = listScrollY\.current \?\? 0/);
  assert.match(screen, /scrollToOffset\(\{ offset: lockedScrollY\.current, animated: false \}\)/);
  assert.match(screen, /lockedScrollCorrection\(y, locked\)[\s\S]*?scrollToOffset\(\{ offset: correction, animated: false \}\)/);
  assert.match(screen, /else if \(next\.size === 0\) lockedScrollY\.current = null/);
  assert.match(entry, /setOwnMenuLock\(true\);[\s\S]*?overlay\.update\(overlayId, \{ interactive: true/);
  assert.match(entry, /const handleLongPress = \(\) => \{[\s\S]*?setOwnMenuLock\(true\);\s*openContextMenu\(entryRef\.current, true\)/);
  assert.match(entry, /const resetOverlay = useCallback\([\s\S]*?setOwnMenuLock\(false\)/);
  assert.match(entry, /useEffect\(\(\) => \(\) => \{[\s\S]*?setOwnMenuLock\(false\)/);
  assert.match(entry, /previousWindow\.current = \{ width, height: windowHeight \};\s*resetOverlay\(\)/);
  assert.match(entry, /overlayPrepared\.current && \(listing\.status !== 'complete' \|\| moving \|\| selected \|\| loading\)/);
});
