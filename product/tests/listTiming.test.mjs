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

test('development builds also time a stat per name and each per-item step', async () => {
  const source = await readFile(new URL('../modules/tidyin-files/ios/FolderBookmark.swift', import.meta.url), 'utf8');
  assert.match(source, /#if DEBUG(?:(?!#endif)[\s\S])*fstatat\(probeDirectory(?:(?!#endif)[\s\S])*"statEach"/);
  for (const stage of ['childTypeTime', 'childBoundaryTime', 'childIdentityTime', 'childNameTime']) {
    assert.ok(source.includes(`times.add("${stage}"`), stage);
  }
});

test('development builds check whether names alone tell folders from files', async () => {
  const source = await readFile(new URL('../modules/tidyin-files/ios/FolderBookmark.swift', import.meta.url), 'utf8');
  assert.match(source, /#if DEBUG(?:(?!#endif)[\s\S])*readdir\(stream\)(?:(?!#endif)[\s\S])*"typedUnknown"/);
  assert.match(source, /#if DEBUG\s+trace\.record\("listedFolders"/);
});
