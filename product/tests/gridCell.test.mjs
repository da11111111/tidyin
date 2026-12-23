import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const [entry, media, trash, preview, styles] = await Promise.all(['../src/LibraryEntry.tsx', '../src/MediaGrid.tsx',
  '../src/TrashGridItem.tsx', '../src/LibraryPreview.tsx', '../src/libraryStyles.ts'].map(read));

test('grid cells are narrow apart sideways and keep the name clear of the next row', () => {
  assert.match(styles, /gridCell: \{ paddingHorizontal: 1, paddingBottom: 8 \}/);
  assert.match(styles, /gridItemLabel: \{[^}]*textAlign: 'center'/);
  assert.doesNotMatch(styles, /paddingRight: 32|cardAction/);
  for (const source of [entry, media, trash]) assert.match(source, /libraryStyles\.gridCell|styles\.gridCell/);
});

test('every grid picture is square with a small corner, the list row stays as it was', () => {
  assert.match(entry, /const aspectRatios = \{ 1: undefined, 2: 1, 3: 1, 4: 1 \};/);
  assert.match(entry, /grid=\{currentColumns !== 1\}/);
  assert.match(media, /ratio=\{1\} grid/);
  assert.match(trash, /ratio=\{1\} grid/);
  assert.match(preview, /grid && styles\.gridPreview/);
  assert.match(preview, /gridPreview: \{ borderRadius: 2 \}/);
  assert.match(preview, /preview: \{[^}]*borderRadius: 12 \}/);
});

test('a folder without a picture looks like a folder until its contents are shown', () => {
  assert.match(preview, /const folderShape = grid && item\.kind === 'folder' && !showImage;/);
  assert.match(preview, /backgroundColor: folderShape && !lifted && !contents \? 'transparent' : colors\.card/);
});

test('grid cards have no menu button; long press and the accessibility action open the menu', () => {
  assert.doesNotMatch(media, /ellipsis/);
  assert.equal(entry.match(/name="ellipsis"/g).length, 1);
  for (const source of [entry, media]) {
    assert.match(source, /name: 'menu', label: text\.itemActions/);
    assert.match(source, /openContextMenu\(entryRef\.current\)/);
    assert.match(source, /onContextLongPress/);
  }
});

test('a lifted folder without a cover shows the card without sharing the lift animation', async () => {
  const { readFile } = await import('node:fs/promises');
  const preview = await readFile(new URL('../src/LibraryPreview.tsx', import.meta.url), 'utf8');
  assert.match(preview, /!\(folderShape && \(lifted \|\| contents\)\) && <SymbolView/);
  const entry = await readFile(new URL('../src/LibraryEntry.tsx', import.meta.url), 'utf8');
  assert.match(entry, /lifted=\{lifted\}/);
  const hook = await readFile(new URL('../src/useLibraryContextMenu.ts', import.meta.url), 'utf8');
  assert.match(hook, /previewStarted\.current = true;\s*setLifted\(true\);/);
  assert.doesNotMatch(preview, /previewValues|lift\.interpolate/);
});
