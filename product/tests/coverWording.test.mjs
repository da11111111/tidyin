import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const strings = JSON.parse(await readFile(new URL('../src/localization.generated.json', import.meta.url), 'utf8'));

test('the menu says "表紙に設定" without naming the containing folder', () => {
  assert.equal(strings.ja.setCover, '表紙に設定');
  assert.equal(strings.en.setCover, 'Set as cover');
});
