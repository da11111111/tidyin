import assert from 'node:assert/strict';
import test from 'node:test';

import { describeOpenFailure, failureText } from '../src/openFailure.ts';

const file = (state) => async () => ({ state });

test('the reason the viewer gives is shown with the format it could not play', async () => {
  const text = { mediaUnsupported: 'unsupported', mediaUnreadable: 'unreadable', mediaBusy: 'busy', mediaUnavailable: 'other' };
  const failure = await describeOpenFailure({ reason: 'unsupported', detail: 'hev1' }, 'a.mp4', file('present'));
  assert.equal(failureText(text, failure), 'unsupported (hev1)');
  assert.equal((await describeOpenFailure({ reason: 'unreadable' }, 'a.mp4', file('present'))).key, 'mediaUnreadable');
  assert.equal((await describeOpenFailure({ reason: 'busy' }, 'a.mp4', file('present'))).key, 'mediaBusy');
  assert.equal(failureText(text), 'other');
});

test('an installed build that gives no reason still tells a gone or unreachable file apart', async () => {
  assert.equal((await describeOpenFailure({}, 'a.mp4', file('absent'))).key, 'mediaMissing');
  assert.equal((await describeOpenFailure({}, 'a.mp4', file('unknown'))).key, 'mediaUnreadable');
  assert.equal((await describeOpenFailure({}, 'a.mp4', async () => { throw new Error('x'); })).key, 'mediaUnreadable');
  assert.deepEqual(await describeOpenFailure({}, 'dir/a.MKV', file('present')), { key: 'mediaUnsupported', detail: 'mkv' });
  assert.deepEqual(await describeOpenFailure({}, 'a.mp4', file('present')), { key: 'mediaUnavailable' });
});
