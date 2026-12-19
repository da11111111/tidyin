import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const entrySource = readFileSync(new URL('../src/LibraryEntry.tsx', import.meta.url), 'utf8');

test('opens the shared item menu from pressure input and does not bind it to long press', () => {
  assert.match(entrySource, /Gesture\.ForceTouch\(\)/);
  assert.match(entrySource, /\.minForce\(0\.6\)/);
  assert.match(entrySource, /setMenu\(\{ x: event\.absoluteX/);
  assert.doesNotMatch(entrySource, /onLongPress/);
});

test('includes selection and destructive delete actions in the item menu', () => {
  assert.match(entrySource, /id: 'select'/);
  assert.match(entrySource, /id: 'delete'/);
  assert.match(entrySource, /action\.destructive \? '#FF453A'/);
});
