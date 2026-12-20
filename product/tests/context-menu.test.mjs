import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const entrySource = readFileSync(new URL('../src/LibraryEntry.tsx', import.meta.url), 'utf8');

test('opens the shared item menu from long press without force thresholds', () => {
  assert.doesNotMatch(entrySource, /Gesture\.ForceTouch\(\)|minForce/);
  assert.match(entrySource, /onLongPress=\{onContextLongPress\}/);
  assert.match(entrySource, /openContextMenu\(entryRef\.current\)/);
  assert.match(entrySource, /delayLongPress=\{300\}/);
  assert.match(entrySource, /Animated\.spring\(pressScale/);
  assert.match(entrySource, /Animated\.spring\(menuTargetScale/);
  assert.match(entrySource, /testID=\{`library\.actions\.\$\{item\.name\}`\}/);
});

test('includes selection and destructive delete actions in the item menu', () => {
  assert.match(entrySource, /id: 'select'/);
  assert.match(entrySource, /id: 'delete'/);
  assert.match(entrySource, /action\.destructive \? '#FF453A'/);
});
