import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('folder previews cannot enumerate the file provider when an index is missing', () => {
  const source = readFileSync(new URL('../src/previewDirectory.ts', import.meta.url), 'utf8');
  assert.match(source, /readDirectorySnapshot\(/);
  assert.doesNotMatch(source, /\breadDirectory\s*\(/);
  assert.match(source, /if \(!snapshot\) return \{ status: 'incomplete' as const \}/);
});

test('search and expanded library views use completed indexes', () => {
  const source = readFileSync(new URL('../src/useLibraryResults.ts', import.meta.url), 'utf8');
  assert.match(source, /readIndexedDirectory\(/);
  assert.doesNotMatch(source, /\b(?:readDirectory|readPublicDirectory|readAndIndex)\s*\(/);
});
