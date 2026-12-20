import assert from 'node:assert/strict';
import test from 'node:test';
import config from '../app.config.js';
import { createRootProbe } from '../src/rootProbe.ts';

test('root diagnostics only run on demand and never select a new managed root', async () => {
  const calls = [];
  const rows = [{ stage: 'bookmark', ok: false, code: 260, attempt: 1, elapsedMs: 4 }];
  const probe = createRootProbe({
    selectRoot: () => assert.fail('must not persist selection'),
    probeRoot: async (...args) => { calls.push(args); return rows; },
  });
  assert.deepEqual(calls, []);
  assert.deepEqual(await probe(), rows);
  assert.deepEqual(calls.shift(), ['all', 1, 0]);
  for (const check of ['url', 'access', 'attributes', 'list', 'bookmark', 'resolve']) {
    await probe(check, 3, 3000);
    assert.deepEqual(calls.shift(), [check, 3, 3000]);
  }
});

test('invalid probes stop before the picker and older builds report missing support', async () => {
  const probe = createRootProbe({ probeRoot: () => assert.fail() });
  for (const args of [['path'], ['all', 0], ['all', 4], ['all', 1.2], ['all', 2, -1],
    ['all', 2, 3001], ['all', 2, NaN], ['all', 1, 0.5]]) {
    await assert.rejects(probe(...args), RangeError);
  }
  for (const module of [null, {}]) await assert.rejects(createRootProbe(module)(), /does not include/);
});

test('a failed probe releases single-flight protection and cancellation returns no results', async () => {
  const pending = Promise.withResolvers();
  let first = true;
  const probe = createRootProbe({ probeRoot() {
    if (!first) return Promise.resolve([]);
    first = false;
    return pending.promise;
  } });
  const result = probe();
  await assert.rejects(probe(), /already running/);
  pending.reject(new Error('fixture'));
  await assert.rejects(result, /fixture/);
  assert.deepEqual(await probe(), []);
});

test('the IPA includes only a numeric Actions run ID, only in development', () => {
  const env = process.env;
  try {
    process.env = { TIDYIN_DEVICE_DEV_BUILD: '1', GITHUB_RUN_ID: '50653506001' };
    const id = () => config({ config: {} }).ios.infoPlist.TidyinBuildID;
    assert.equal(id(), '50653506001');
    process.env.TIDYIN_DEVICE_DEV_BUILD = '0';
    assert.equal(id(), undefined);
    process.env.TIDYIN_DEVICE_DEV_BUILD = '1';
    process.env.GITHUB_RUN_ID = 'invalid/name';
    assert.equal(id(), undefined);
  } finally {
    process.env = env;
  }
});
