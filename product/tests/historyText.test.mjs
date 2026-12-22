import assert from 'node:assert/strict';
import test from 'node:test';

import { playbackTime } from '../src/historyText.ts';

test('playback positions read as minutes, or hours once there are any', () => {
  assert.equal(playbackTime(0), '0:00');
  assert.equal(playbackTime(252_900), '4:12');
  assert.equal(playbackTime(3_723_000), '1:02:03');
});
