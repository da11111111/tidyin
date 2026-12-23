import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('every screen draws the same line under its title row', () => {
  const screens = readdirSync(new URL('../app/', import.meta.url))
    .filter((name) => name.endsWith('.tsx') && name !== '_layout.tsx');
  assert.ok(screens.length >= 11);
  for (const name of screens) {
    // The library screen's title row is its own component.
    const source = read(name === 'index.tsx' ? '../src/LibraryHeader.tsx' : `../app/${name}`);
    assert.equal(source.split('<HeaderLine />').length - 1, 1, name);
  }
});

test('the title row stays put while the screen under it scrolls', () => {
  for (const name of ['settings', 'folders', 'playback', 'security', 'contact', 'commerce-notice']) {
    const source = read(`../app/${name}.tsx`);
    assert.ok(source.indexOf('<HeaderLine />') < source.indexOf('<ScrollView'), name);
  }
});
