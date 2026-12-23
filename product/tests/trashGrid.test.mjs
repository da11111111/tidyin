import assert from 'node:assert/strict';
import test from 'node:test';

import { trashDaysRemaining, trashPreviewSource, trashTimeLeft } from '../src/trashGrid.ts';
import { trashRetentionMs } from '../src/trashPlan.ts';

const item = {
  kind: 'photo', original_locator: 'albums/trip.jpg', trash_locator: '.tidyin-trash-0123456789abcdef0123456789abcdef/abc-trip.jpg',
  fingerprint: 'photo-id', state: 'held',
};

test('shows remaining days through the retention boundary', () => {
  assert.equal(trashDaysRemaining(0), 7);
  assert.equal(trashDaysRemaining(86_400_000 + 1), 6);
  assert.equal(trashDaysRemaining(trashRetentionMs - 1), 1);
  assert.equal(trashDaysRemaining(trashRetentionMs), 0);
  assert.equal(trashDaysRemaining(trashRetentionMs + 1), 0);
  assert.equal(trashDaysRemaining(-1), 7);
  assert.equal(trashDaysRemaining(NaN), 0);
});

test('resolves only held media within the private trash container', () => {
  assert.deepEqual(trashPreviewSource(item), { path: item.trash_locator, identity: 'photo-id', kind: 'photo' });
  assert.equal(trashPreviewSource({ ...item, state: 'purge_pending' }), null);
  for (const locator of ['albums/trip.jpg', '.tidyin-trash-0123456789abcdef0123456789abcdef/../trip.jpg',
    '.tidyin-trash-0123456789abcdef0123456789abcdef/..']) {
    assert.equal(trashPreviewSource({ ...item, trash_locator: locator }), null);
  }
  assert.equal(trashPreviewSource({ ...item, kind: 'archive' }), null);
});

test('maps folder members under their own trash location and rejects unrelated or unsafe paths', () => {
  const folder = { ...item, kind: 'folder', original_locator: 'albums/trip', fingerprint: 'folder-id' };
  const member = { relative_path: 'albums/trip/sub/photo.jpg', provider_id: 'child-id', kind: 'photo' };
  assert.deepEqual(trashPreviewSource(folder, member), {
    path: item.trash_locator + '/sub/photo.jpg', identity: 'child-id', kind: 'photo',
  });
  assert.equal(trashPreviewSource(folder, { ...member, relative_path: 'albums/trip-other/photo.jpg' }), null);
  assert.equal(trashPreviewSource(folder, { ...member, relative_path: 'albums/trip/../other.jpg' }), null);
  assert.equal(trashPreviewSource(folder, { ...member, provider_id: null }), null);
});

test('the last day is counted in hours', () => {
  const hour = 3_600_000;
  const left = (ms) => trashTimeLeft(trashRetentionMs - ms);
  assert.deepEqual(left(trashRetentionMs), { unit: 'days', count: 7 });
  assert.deepEqual(left(24 * hour), { unit: 'days', count: 1 });
  assert.deepEqual(left(24 * hour - 1), { unit: 'hours', count: 23 });
  assert.deepEqual(left(hour), { unit: 'hours', count: 1 });
  assert.deepEqual(left(hour - 1), { unit: 'underHour' });
  assert.deepEqual(left(0), { unit: 'expired' });
  assert.deepEqual(trashTimeLeft(NaN), { unit: 'expired' });
});
