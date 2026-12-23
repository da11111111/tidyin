import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const source = read('../app/index.tsx');
const breadcrumb = read('../src/LibraryBreadcrumb.tsx');
const titleRow = read('../src/LibraryHeader.tsx');

test('library header shows folder, video and photo counts without available space', () => {
  const headerStart = breadcrumb.indexOf('<View style={styles.folderStats}>');
  const headerEnd = breadcrumb.indexOf('</View>}', headerStart);
  assert.notEqual(headerStart, -1);
  assert.notEqual(headerEnd, -1);
  const counts = breadcrumb.slice(headerStart, headerEnd);
  // A kind that is absent is left out, and the others close up to the right.
  assert.match(counts, /\['folder', 'video', 'photo'\] as const/);
  assert.match(counts, /item\.kind === kind/);
  assert.match(counts, /style=\{styles\.folderStat\}/);
  assert.match(counts, /return count > 0 && <View key=\{kind\}/);
  assert.doesNotMatch(source + breadcrumb, /listing\.availableBytes/);
});

test('keeps search and add in the header during selection', () => {
  const start = titleRow.indexOf('<View style={styles.header}');
  assert.ok(start >= 0);
  const header = titleRow.slice(start);
  assert.match(header, /<IconButton symbol="magnifyingglass"/);
  assert.match(header, /<IconButton symbol=\{addOpen \? 'xmark' : 'plus'\}/);
  assert.doesNotMatch(header, /\bselected\b(?!\s*=\{searchOpen\})/);
  const menuStart = source.indexOf('const addActions');
  const menuEnd = source.indexOf('return (', menuStart);
  assert.ok(menuStart >= 0 && menuEnd > menuStart);
  const menu = source.slice(menuStart, menuEnd);
  assert.doesNotMatch(menu, /!selected/);
  assert.match(menu, /requestFolder/);
  assert.match(menu, /pickImportFiles/);
  assert.match(menu, /pickImportPhotos/);
});
