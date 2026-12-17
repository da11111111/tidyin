import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const configure = require('../app.config.js');
const base = require('../app.json').expo;

test('device development adds local network settings only when requested', () => {
  const previous = process.env.TIDYIN_DEVICE_DEV_BUILD;
  try {
    delete process.env.TIDYIN_DEVICE_DEV_BUILD;
    assert.equal(configure({ config: base }).ios.infoPlist.NSAppTransportSecurity, undefined);
    process.env.TIDYIN_DEVICE_DEV_BUILD = '1';
    const plist = configure({ config: base }).ios.infoPlist;
    assert.equal(plist.NSAppTransportSecurity.NSAllowsLocalNetworking, true);
    assert.ok(plist.NSLocalNetworkUsageDescription);
    assert.equal(plist.NSFaceIDUsageDescription, base.ios.infoPlist.NSFaceIDUsageDescription);
  } finally {
    if (previous === undefined) delete process.env.TIDYIN_DEVICE_DEV_BUILD;
    else process.env.TIDYIN_DEVICE_DEV_BUILD = previous;
  }
});

test('the Expo development client plugin and LAN launch command are configured', () => {
  const pkg = require('../package.json');
  assert.ok(base.plugins.includes('expo-dev-client'));
  assert.match(pkg.dependencies['expo-dev-client'], /^\d+\.\d+\.\d+$/);
  assert.equal(pkg.scripts['dev:ios:device'], 'expo start --dev-client --lan');
});
