import assert from 'node:assert/strict';
import test from 'node:test';

import { shouldOfferAd } from '../src/monetizationPolicy.ts';

test('only explicit import, compression and extraction can offer ads', () => {
  const state = { ready: true, paid: false, adsConfigured: true };
  for (const operation of ['import', 'compress', 'extract', 'organize']) assert.equal(shouldOfferAd(state, operation), true);
  for (const operation of ['launch', 'browse', 'move', 'delete']) assert.equal(shouldOfferAd(state, operation), false);
});
test('paid, unconfigured or unresolved entitlement never offers an ad', () => {
  const state = { ready: true, paid: false, adsConfigured: true };
  for (const override of [{ paid: true }, { ready: false }, { adsConfigured: false }]) {
    assert.equal(shouldOfferAd({ ...state, ...override }, 'import'), false);
  }
});
