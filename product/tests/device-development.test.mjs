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

test('approved advertising requires real IDs and excludes test mode', () => {
  const keys = ['TIDYIN_ADS_APPROVED', 'TIDYIN_ADS_TEST', 'TIDYIN_ADMOB_APP_ID', 'TIDYIN_ADMOB_INTERSTITIAL_ID'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    for (const key of keys) delete process.env[key];
    process.env.TIDYIN_ADS_APPROVED = '1';
    assert.throws(() => configure({ config: base }), /production AdMob IDs/);
    process.env.TIDYIN_ADMOB_APP_ID = 'ca-app-pub-1234567890123456~1234567890';
    process.env.TIDYIN_ADMOB_INTERSTITIAL_ID = 'ca-app-pub-1234567890123456/1234567890';
    assert.equal(configure({ config: base }).ios.infoPlist.TidyinAdsApproved, true);
    process.env.TIDYIN_ADS_TEST = '1';
    assert.throws(() => configure({ config: base }), /test mode off/);
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});
