import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('iOS uses the exact approved 1024-square icon source', () => {
  const config = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  assert.equal(config.expo.ios.icon, './assets/icon.png');

  const source = readFileSync(new URL('../assets/icon-source.jpg', import.meta.url));
  assert.equal(createHash('sha256').update(source).digest('hex'),
    'b676b8140f9a60e88bdcf8611364449db1c2de6b2caccb3db5371fc0e1127211');
  const icon = readFileSync(new URL('../assets/icon.png', import.meta.url));
  assert.deepEqual(icon.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  assert.equal(icon.readUInt32BE(16), 1024);
  assert.equal(icon.readUInt32BE(20), 1024);
});
