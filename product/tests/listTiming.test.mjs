import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('development builds time a names-only listing ahead of the real one', async () => {
  const source = await readFile(new URL('../modules/tidyin-files/ios/FolderBookmark.swift', import.meta.url), 'utf8');
  const probe = source.indexOf('RootSelectionTrace.children(at: directory, keys: [])');
  const real = source.indexOf('RootSelectionTrace.children(at: directory, keys: Array(keys), trace: trace)');
  // Ahead of it: the other order would only measure what was already fetched.
  assert.ok(probe > 0 && real > probe);
  assert.match(source, /#if DEBUG(?:(?!#endif)[\s\S])*keys: \[\]\)(?:(?!#endif)[\s\S])*"namesOnly"/);
});
