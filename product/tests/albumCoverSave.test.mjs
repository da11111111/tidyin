import assert from 'node:assert/strict';
import test from 'node:test';

import { persistAlbumCover } from '../src/albumCoverSave.ts';
import { setDiagnosticSink } from '../src/diagnostics.ts';

test('cover diagnostics distinguish unavailable image, rejected index and failed write', async () => {
  const stages = [];
  setDiagnosticSink((operation, stage) => stages.push([operation, stage]));
  const image = async () => 'fixture';
  await assert.doesNotReject(async () => {
    assert.equal(await persistAlbumCover(async () => null, async () => assert.fail('Unexpected write')), 'imageUnavailable');
    assert.equal(await persistAlbumCover(image, async () => false), 'saveFailed');
    assert.equal(await persistAlbumCover(image, async () => { throw new Error('write failed'); }), 'saveFailed');
    assert.equal(await persistAlbumCover(image, async (jpeg) => jpeg === 'fixture'), 'saved');
  });
  assert.deepEqual(stages, ['imageUnavailable', 'indexRejected', 'writeDatabase', 'saved'].map((stage) => ['albumCover', stage]));
});
