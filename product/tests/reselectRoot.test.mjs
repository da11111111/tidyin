import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const swift = await readFile(new URL('../modules/tidyin-files/ios/FolderBookmark.swift', import.meta.url), 'utf8');

test('the folder id still comes from the saved bookmark', () => {
  assert.match(swift, /id: scopeIdentifier\(bookmark\), securityScoped: true/);
});

test('picking the folder already selected keeps its bookmark, so its id and index stay', () => {
  assert.match(swift, /if !savedBookmarkPoints\(to: url, at: destination\) \{\s*try bookmark\.write\(to: destination/);
  assert.match(swift, /resolved\.standardizedFileURL == url\.standardizedFileURL/);
});
