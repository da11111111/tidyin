import assert from 'node:assert/strict';
import test from 'node:test';
import { formatMessage, labelsFor, languageFrom } from '../src/localization.ts';

test('language selection accepts only supported languages', () => {
  assert.equal(languageFrom('ja'), 'ja');
  assert.equal(languageFrom('en'), 'en');
  assert.equal(languageFrom('fr'), undefined);
});

test('catalog formats plural forms, positions and literal percentages', () => {
  assert.equal(labelsFor('en').itemCount(0), '0 items');
  assert.equal(labelsFor('en').itemCount(1), '1 item');
  assert.equal(labelsFor('en').itemCount(2), '2 items');
  assert.equal(labelsFor('ja').itemCount(1), '1件');
  assert.equal(labelsFor('en').trashDays(1), '1 day remaining');
  assert.equal(labelsFor('en').compressProgress(25), 'Compressing (25%)');
  assert.equal(labelsFor('en').originalRemovalResult(2, 5), 'Source files: 2 deleted, 3 kept.');
  assert.match(labelsFor('ja').importResult(1, 2, 3, true), /取り込みを中止/);
  assert.throws(() => formatMessage('%2$lld', [1]));
});
