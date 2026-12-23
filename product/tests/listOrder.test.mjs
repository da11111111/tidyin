// The order a list is shown in, fixed for every sort choice so that speeding it up cannot change it.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { listVisible, filterVisible } from '../src/libraryOrder.ts';

let seed = 7;
const roll = (n) => (seed = (seed * 48271) % 2147483647) % n;
const words = ['img', 'IMG', 'Ａｂｃ', 'abc', '旅行', 'りょこう', 'file 2', 'file 10', 'é', 'e'];
const items = Array.from({ length: 400 }, (_, i) => ({
  name: words[roll(words.length)] + roll(30) + '-' + i, kind: ['folder', 'photo', 'video'][roll(3)],
  ...(roll(3) ? {} : { displayName: words[roll(words.length)] }),
  sizeBytes: roll(4) ? roll(20) : null, folderSizeBytes: roll(4) ? roll(20) : undefined,
  addedAt: roll(4) ? roll(20) : null, modifiedAt: roll(4) ? roll(20) : null,
}));
const digest = (list) => createHash('sha256').update(list.map((item) => item.name).join('|')).digest('hex').slice(0, 16);

test('every sort choice keeps its order', () => {
  const results = [];
  for (const field of ['name', 'addedAt', 'modifiedAt', 'sizeBytes']) {
    for (const descending of [false, true]) {
      for (const foldersFirst of [false, true]) results.push(digest(listVisible(items, '', { field, descending, foldersFirst }, 'all')));
    }
  }
  assert.equal(digest(results.map((name) => ({ name }))), process.env.PIN ?? '091c94e652fbd0a4');
});

test('search matches regardless of width and case, also when typed again', () => {
  for (const [query, filter, count] of [['ABC', 'all', null], ['ａｂｃ', 'all', null], ['旅行', 'photo', null]]) {
    const first = filterVisible(items, query, filter).map((item) => item.name);
    assert.deepEqual(filterVisible(items, query, filter).map((item) => item.name), first, String(count));
    assert.ok(first.length > 0);
  }
  assert.equal(filterVisible(items, 'ABC', 'all').length, filterVisible(items, 'ａｂｃ', 'all').length);
});
