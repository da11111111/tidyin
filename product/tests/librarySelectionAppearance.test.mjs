import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const entry = readFileSync(new URL('../src/LibraryEntry.tsx', import.meta.url), 'utf8');
const preview = readFileSync(new URL('../src/LibraryPreview.tsx', import.meta.url), 'utf8');

test('marks selected previews with a blue border instead of corner circles', () => {
  assert.match(entry, /selected=\{!!selected && !!marked\}/);
  assert.doesNotMatch(entry, /name=\{marked \? 'checkmark\.circle\.fill' : 'circle'\}/);
  assert.match(preview, /\{selected && <View pointerEvents="none" style=\{\[styles\.selectionBorder, grid && styles\.gridPreview, \{ borderColor: colors\.primary \}\]\}/);
  assert.match(preview, /selectionBorder: \{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderWidth: 3, borderRadius: 12 \}/);
});
