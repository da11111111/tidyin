import assert from 'node:assert/strict';
import test from 'node:test';

import { planExtraction } from '../src/archiveEntries.ts';
import { extractionFolderName } from '../src/archiveDestination.ts';
import { importedArchiveCopies } from '../src/archiveRetention.ts';
import { publishImport } from '../src/importRecovery.ts';
import { planRarGroup } from '../src/rarVolumes.ts';
import { planZipSelection } from '../src/zipSelection.ts';

const file = (name, bytes = 12) => ({ name, kind: 'file', bytes });
const directory = (name) => ({ name, kind: 'directory', bytes: 0 });
const first = (name) => ({ name, header: 'first' });
const next = (name) => ({ name, header: 'continuation' });

test('treats only the same verified imported identity as a managed archive copy', () => {
  const candidates = [
    { path: 'folder/a.rar', fingerprint: 'same' },
    { path: 'folder/b.rar', fingerprint: 'replaced' },
    { path: 'folder/c.rar', fingerprint: 'original' },
    { path: '../a.rar', fingerprint: 'invalid' },
  ];
  const imports = [
    { destination: 'folder/a.rar', fingerprint: 'same' },
    { destination: 'folder/b.rar', fingerprint: 'previous' },
    { destination: '../a.rar', fingerprint: 'invalid' },
  ];
  assert.deepEqual(importedArchiveCopies([...candidates, candidates[0]], imports), [candidates[0]]);
});

test('derives extraction folders from the first volume and advances past existing names', () => {
  assert.equal(extractionFolderName('Trip.part001.rar', 'rar', 'numbered', ['trip', 'Trip (1)']), 'Trip (2)');
  assert.equal(extractionFolderName('Trip.part001.rar', 'rar', 'legacy', []), 'Trip.part001');
  assert.equal(extractionFolderName('Trip.zip', 'zip', 'standalone', ['Trip']), 'Trip (1)');
  assert.equal(extractionFolderName('a/Trip.zip', 'zip', 'standalone', []), null);
});

test('accepts nested names, explicit empty folders and files above the ZIP32 threshold', () => {
  const bytes = 13 * 1024 ** 3;
  const plan = planExtraction([file('a/photo.jpg', bytes), directory('a/'), file('b/photo.jpg'), directory('empty/')], bytes + 12);
  assert.equal(plan.status, 'ready');
  assert.deepEqual(plan.entries.map(({ segments }) => segments), [['a', 'photo.jpg'], ['a'], ['b', 'photo.jpg'], ['empty']]);
  assert.equal(plan.bytes, bytes + 12);
});

test('rejects out-of-bound names, links, encrypted entries, collisions and insufficient space', () => {
  for (const name of ['/absolute/file', '../file', 'a/../file', 'a//file', 'C:/file', 'a\\file']) {
    assert.deepEqual(planExtraction([file(name)], 100), { status: 'rejected', reason: 'unsafe_path' });
  }
  assert.deepEqual(planExtraction([{ ...file('link'), kind: 'link' }], 100), { status: 'rejected', reason: 'unsupported_entry' });
  assert.deepEqual(planExtraction([{ ...file('file'), encrypted: true }], 100), { status: 'rejected', reason: 'encrypted' });
  assert.deepEqual(planExtraction([file('a'), file('a/b')], 100), { status: 'rejected', reason: 'collision' });
  assert.deepEqual(planExtraction([file('a/É.jpg'), file('a/E\u0301.jpg')], 100), { status: 'rejected', reason: 'collision' });
  assert.deepEqual(planExtraction([file('a'), file('A')], 100), { status: 'rejected', reason: 'collision' });
  assert.deepEqual(planExtraction([file('file')], 11), { status: 'rejected', reason: 'capacity' });
});

test('recognizes every supported RAR naming style when a continuation is selected', () => {
  for (const names of [
    ['a.1.rar', 'a.2.rar'], ['a.001.rar', 'a.002.rar'],
    ['a.part1.rar', 'a.part2.rar'], ['a.part01.rar', 'a.part02.rar'],
    ['a.rar', 'a.r00', 'a.r01'], ['a.2026.rar', 'a.2026.r00'],
  ]) {
    const volumes = names.map((name, index) => index ? next(name) : first(name));
    assert.deepEqual(planRarGroup(volumes.at(-1), volumes), { status: 'ready', first: names[0], volumes: names });
  }
});

test('reports known missing RAR volumes and keeps an internally standalone file separate', () => {
  const selected = next('a.part05.rar');
  const plan = planRarGroup(selected, [next('a.part03.rar')]);
  assert.equal(plan.status, 'missing');
  assert.deepEqual([...plan.names], ['a.part01.rar', 'a.part02.rar', 'a.part04.rar']);
  const standalone = { name: 'a.rar', header: 'standalone' };
  assert.deepEqual(planRarGroup(standalone, [next('a.r00')]), { status: 'ready', first: 'a.rar', volumes: ['a.rar'] });
  const boundary = planRarGroup(next('a.part100.rar'), [first('a.part01.rar'), next('a.part99.rar')]);
  assert.equal(boundary.status, 'missing');
  assert.deepEqual([...boundary.names].slice(0, 2), ['a.part02.rar', 'a.part03.rar']);
  assert.equal([...boundary.names].at(-1), 'a.part98.rar');
});

test('omits the single selected folder name and avoids duplicating its selected descendants', () => {
  const folder = { rootId: 'root', path: ['albums'], name: 'a', kind: 'folder', expectedIdentity: 'folder-id' };
  const photo = { rootId: 'root', path: ['albums', 'a'], name: 'photo.jpg', kind: 'photo', expectedIdentity: 'photo-id' };
  assert.deepEqual(planZipSelection([photo, folder, photo]), {
    status: 'ready', rootId: 'root',
    inputs: [{ path: 'albums/a', expectedIdentity: 'folder-id', archivePrefix: [] }],
  });
  const other = { ...photo, path: ['albums', 'b'], expectedIdentity: 'other-id' };
  const plan = planZipSelection([photo, other]);
  assert.equal(plan.status, 'ready');
  assert.deepEqual(plan.inputs.map(({ archivePrefix }) => archivePrefix), [
    ['albums', 'a', 'photo.jpg'], ['albums', 'b', 'photo.jpg'],
  ]);
  assert.equal(planZipSelection([photo, { ...other, rootId: 'other-root' }]).status, 'rejected');
});

test('keeps both selected photos relative to the displayed folder through an extraction plan', () => {
  const photos = ['first.jpg', 'second.jpg'].map((name) => ({
    rootId: 'root', path: ['albums', 'trip'], name, kind: 'photo', expectedIdentity: name,
  }));
  const zipped = planZipSelection(photos, ['albums', 'trip']);
  assert.equal(zipped.status, 'ready');
  assert.deepEqual(zipped.inputs.map(({ path, archivePrefix }) => [path, archivePrefix]), [
    ['albums/trip/first.jpg', ['first.jpg']], ['albums/trip/second.jpg', ['second.jpg']],
  ]);
  const extracted = planExtraction(zipped.inputs.map(({ archivePrefix }) => file(archivePrefix.join('/'))), 24);
  assert.equal(extracted.status, 'ready');
  assert.deepEqual(extracted.entries.map(({ segments }) => segments), [['first.jpg'], ['second.jpg']]);
  assert.equal(planZipSelection(photos, ['other']).status, 'rejected');
  const nested = planZipSelection([
    { ...photos[0], path: ['albums', 'trip', 'a'], name: 'photo.jpg' },
    { ...photos[1], path: ['albums', 'trip', 'b'], name: 'photo.jpg' },
  ], ['albums', 'trip']);
  assert.equal(nested.status, 'ready');
  assert.deepEqual(nested.inputs.map(({ archivePrefix }) => archivePrefix), [['a', 'photo.jpg'], ['b', 'photo.jpg']]);
});

test('publishes only a verified staging file, then reconciles a committed provider error', async () => {
  const address = { staged: '.staging/tmp', destination: 'album/a.jpg', fingerprint: 'observed' };
  let current = address.staged;
  let publishing = false;
  const ports = {
    inspect: async (path) => path === current
      ? { state: 'present', fingerprint: 'observed' } : { state: 'absent' },
    markPublishing: async () => { publishing = true; return true; },
    publish: async () => {
      assert.equal(publishing, true);
      current = address.destination;
      throw new Error('provider reported an error after the move');
    },
    commit: async () => true,
  };
  assert.equal(await publishImport(ports, { ...address, fingerprint: 'stale' }, true), 'pending');
  assert.equal(publishing, false);
  assert.equal(await publishImport(ports, address, true), 'committed');
  assert.equal(await publishImport({ ...ports, publish: async () => assert.fail('never retry a move') }, address, false), 'committed');
});
