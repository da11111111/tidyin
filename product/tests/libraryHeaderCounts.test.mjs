import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../app/index.tsx', import.meta.url), 'utf8');

test('library header shows folder, video and photo counts without available space', () => {
  const headerStart = source.indexOf('<View style={styles.folderStats}>');
  const headerEnd = source.indexOf('</View>', headerStart);
  assert.notEqual(headerStart, -1);
  assert.notEqual(headerEnd, -1);
  const counts = source.slice(headerStart, headerEnd);
  assert.match(counts, /SymbolView name="folder"/);
  assert.match(counts, /item\.kind === 'folder'/);
  assert.match(counts, /SymbolView name="video"/);
  assert.match(counts, /item\.kind === 'video'/);
  assert.match(counts, /SymbolView name="photo"/);
  assert.match(counts, /item\.kind === 'photo'/);
  assert.doesNotMatch(source, /listing\.availableBytes/);
});

test('keeps search and add in the header during selection', () => {
  const start = source.indexOf('<View style={styles.header}');
  const end = source.indexOf('{!moving && listing.status', start);
  assert.ok(start >= 0 && end > start);
  const header = source.slice(start, end);
  assert.match(header, /<IconButton symbol="magnifyingglass"/);
  assert.match(header, /\{!moving && <IconButton symbol=\{addOpen \? 'xmark' : 'plus'\}/);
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
