import assert from 'node:assert/strict';
import test from 'node:test';

import { planRestoreName, planTrashSelection, processExpiredTrash, retainedElapsed, trashRetentionMs } from '../src/trashPlan.ts';

test('moves a selected folder once and refuses incompatible identities and roots', () => {
  const folder = { rootId: 'root', path: [], name: 'album', expectedIdentity: 'folder', kind: 'folder' };
  const photo = { rootId: 'root', path: ['album'], name: 'a.jpg', expectedIdentity: 'photo', kind: 'photo' };
  assert.deepEqual(planTrashSelection([photo, folder, photo]), {
    rootId: 'root', items: [{ ...folder, originalPath: 'album' }],
  });
  assert.equal(planTrashSelection([folder, { ...folder, expectedIdentity: 'other' }]), null);
  assert.equal(planTrashSelection([folder, { ...photo, rootId: 'other' }]), null);
  assert.equal(planTrashSelection([{ ...photo, path: ['..'] }]), null);
});

test('chooses an unused restoration name without overwriting a case or Unicode alias', () => {
  assert.equal(planRestoreName('É.jpg', 'photo', ['e\u0301.jpg', 'É (1).JPG']), 'É (2).jpg');
  assert.equal(planRestoreName('part.1', 'folder', ['part.1']), 'part.1 (1)');
  assert.equal(planRestoreName('.cover', 'other', ['.cover']), '.cover (1)');
});

test('wall-clock changes and reboot do not shorten the seven-day retention period', () => {
  const start = { wallMs: 1_000_000_000, uptimeMs: 3_000 };
  assert.equal(retainedElapsed(start, { wallMs: start.wallMs + trashRetentionMs, uptimeMs: 6_000 }), 0);
  assert.equal(retainedElapsed(start, { wallMs: start.wallMs + trashRetentionMs, uptimeMs: 1_000 }), 0);
  assert.equal(retainedElapsed(start, {
    wallMs: start.wallMs + trashRetentionMs, uptimeMs: start.uptimeMs + trashRetentionMs,
  }), trashRetentionMs);
  assert.equal(retainedElapsed(start, {
    wallMs: start.wallMs + 86_400_000, uptimeMs: start.uptimeMs + 86_400_000,
  }), 86_400_000);
});

test('background expiration stops before starting another deletion and reports unfinished work', async () => {
  const calls = [];
  let active = true;
  const completed = await processExpiredTrash([{ id: 'a' }, { id: 'b' }], () => active, async (id) => {
    calls.push(id);
    active = false;
    return true;
  });
  assert.equal(completed, false);
  assert.deepEqual(calls, ['a']);
  assert.equal(await processExpiredTrash([{ id: 'a' }, { id: 'b' }], () => true, async (id) => id !== 'a'), false);
});
