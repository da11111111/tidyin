import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const swift = await readFile(new URL('../modules/tidyin-files/ios/FolderBookmark.swift', import.meta.url), 'utf8');

test('the folder id still comes from the saved bookmark', () => {
  assert.match(swift, /id: scopeIdentifier\(bookmark\), securityScoped: true/);
});

test('a folder chosen before keeps the bookmark it had, so its id and index come back', () => {
  assert.match(swift, /let kept = known \?\? bookmark\s*try kept\.write\(to: destination/);
  assert.match(swift, /if let current = try\? Data\(contentsOf: destination\) \{ remember\(current\)/);
  assert.match(swift, /resolved\.standardizedFileURL == url\.standardizedFileURL/);
  assert.match(swift, /trace\.record\("knownFolder", value: known == nil \? "new" : "reused"\)/);
});
