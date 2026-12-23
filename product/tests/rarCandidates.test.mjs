// Before extracting, only the archives that can belong to the chosen one are opened.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sameRarSeries } from '../src/rarVolumes.ts';

const folder = ['a.1.rar', 'a.2.rar', 'a.3.rar', 'b.part01.rar', 'b.part02.rar', 'c.rar', 'c.r00', 'c.s01',
  'other.rar', 'aa.1.rar', 'x.2.rar', 'x.2.r00'];
const together = (chosen) => folder.filter((name) => sameRarSeries(chosen, name));

test('every naming of one set stays together and unrelated archives are left alone', () => {
  assert.deepEqual(together('a.2.rar'), ['a.1.rar', 'a.2.rar', 'a.3.rar']);
  assert.deepEqual(together('b.part02.rar'), ['b.part01.rar', 'b.part02.rar']);
  assert.deepEqual(together('c.r00'), ['c.rar', 'c.r00', 'c.s01']);
  assert.deepEqual(together('x.2.rar'), ['x.2.rar', 'x.2.r00']);
  assert.deepEqual(together('other.rar'), ['other.rar']);
});
