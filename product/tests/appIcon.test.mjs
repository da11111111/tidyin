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
    '8e02bd7c61afb5916a60eec7ed37da96d722d85496ff7d9bb81b08eb083f51ab');
  const icon = readFileSync(new URL('../assets/icon.png', import.meta.url));
  assert.deepEqual(icon.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  assert.equal(icon.readUInt32BE(16), 1024);
  assert.equal(icon.readUInt32BE(20), 1024);
  assert.equal(createHash('sha256').update(icon).digest('hex'),
    '4ad263c552665142d65a4de706899a8bb47837229469b39cc637407d1ebe5b12');
});
