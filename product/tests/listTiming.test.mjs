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

test('entries directly in the folder skip the slow check, and nothing else does', async () => {
  const source = await readFile(new URL('../modules/tidyin-files/ios/FolderBookmark.swift', import.meta.url), 'utf8');
  const loop = source.slice(source.indexOf('for (index, child) in children.enumerated()'));
  // Only after links are gone: a link directly in the folder can lead anywhere.
  assert.ok(loop.indexOf('if values.isLink') < loop.indexOf('let isDirect'));
  assert.match(loop, /childName != "\.\."\s+&& listedPaths\.contains \{ child\.path\.utf8\.elementsEqual\("\\\(\$0\)\/\\\(childName\)"\.utf8\) \}/);
  assert.match(source, /let listedPaths = \[directory\.path, directory\.resolvingSymlinksInPath\(\)\.path\]/);
});
