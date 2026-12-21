import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('opening media does not replace the library with its loading view', () => {
  const entry = read('../src/libraryEntryActions.ts');
  const screen = read('../app/index.tsx');
  const play = entry.slice(entry.indexOf('const playMedia ='), entry.indexOf('const actions', entry.indexOf('const playMedia =')));
  const navigation = read('../src/useLibraryNavigation.ts');
  const reopen = navigation.slice(navigation.indexOf('const openLastMedia ='), navigation.indexOf('const handleDirectorySwipe ='));
  for (const handler of [play, reopen]) {
    assert.ok(handler.includes('inFlight'));
    assert.ok(handler.includes('openMedia') || handler.includes('openLibraryMedia'));
    assert.doesNotMatch(handler, /setLoading\(/);
  }
  assert.match(screen, /refreshing=\{loading\}/);
  assert.match(screen, /onRefresh=\{\(\) => \{ void load\(path, false, true\); \}\}/);
});

test('photo and video cover actions remain visible independently of index readiness', () => {
  const entry = read('../src/libraryEntryActions.ts');
  assert.match(entry, /const canShowCover = !!mediaKind && parent\.length > 0;/);
  assert.match(entry, /canShowCover \? \[\{ id: 'cover'/);
  assert.match(entry, /if \(mediaKind === 'photo'\) setCover\(null\);\s*else playMedia\(true\);/);
});
