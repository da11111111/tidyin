import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('every refused move records why, without names or paths', async () => {
  const source = await readFile(new URL('../src/libraryIndex.ts', import.meta.url), 'utf8');
  const move = source.slice(source.indexOf('export async function moveIndexedFiles'));
  const body = move.slice(0, move.indexOf('\n}'));
  for (const stage of ['blockedTarget', 'blockedParent', 'blockedIndex', 'blockedSource', 'blockedIdentity',
    'blockedExists', 'blockedRun', 'pendingRun']) {
    assert.ok(body.includes(`refused('${stage}')`), stage);
  }
  assert.match(source, /const refused = \(stage: string\) => reportDiagnostic\('fileMove', stage, 'error'\);/);
});
