import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('../src/LibraryPreview.tsx', import.meta.url), 'utf8');

test('an open menu shows the whole photo, not the cropped thumbnail, under the original', () => {
  assert.match(source, /item\.kind !== 'folder' && !!uri && <Image[^\n]*\n[^\n]*resizeMode="contain"/);
  assert.ok(source.indexOf('resizeMode="contain"') < source.indexOf('{contents}'));
});

test('the native preview reads a photo through file coordination and records a failure', async () => {
  const swift = await readFile(new URL('../modules/tidyin-files/ios/LivePreviewView.swift', import.meta.url), 'utf8');
  assert.match(swift, /NSFileCoordinator\(\)\.coordinate\(readingItemAt: url/);
  assert.match(swift, /"livePreview", "decodeImage"/);
});

test('closing the menu fades the opened contents back into the thumbnail', async () => {
  assert.match(source, /<Animated\.View[^>]*opacity: contentsOpacity/);
  for (const file of ['LibraryEntry', 'MediaGrid']) {
    const caller = await readFile(new URL(`../src/${file}.tsx`, import.meta.url), 'utf8');
    assert.match(caller, /contentsOpacity=\{contentsFade\}/);
  }
  const hook = await readFile(new URL('../src/useLibraryContextMenu.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(hook, /previewProgress/);
});

test('the small tiles inside a folder are square like the grid, the list keeps its own corners', () => {
  assert.match(source, /ratio=\{1\} radius=\{gridPreviewRadius\}/);
  assert.match(source, /preview: \{[^}]*borderRadius: 12 \}/);
});

test('the contents fade in over the thumbnail once the menu is confirmed', async () => {
  const hook = await readFile(new URL('../src/useLibraryContextMenu.ts', import.meta.url), 'utf8');
  assert.match(hook, /if \(open\) contentsFade\.setValue\(0\);/);
  assert.match(hook, /if \(!expanded\) return;\s*Animated\.timing\(contentsFade, \{ toValue: 1, duration: reduceMotion \? 0 : 220/);
});
