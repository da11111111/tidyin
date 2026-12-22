import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { biometricStep, changeStep, disableStep, enableStep, idleStep, unlockStep } from '../src/lockFlows.ts';

const titles = { current: 'current', next: 'next', confirm: 'confirm' };
const asking = (answers) => {
  const asked = [];
  return { asked, ask: async (title) => { asked.push(title); return answers.shift() ?? null; } };
};
const calls = async (step) => {
  const made = [];
  const native = new Proxy({}, { get: (_target, name) => async (...args) => { made.push([name, ...args]); return 'ok'; } });
  assert.equal(typeof step, 'function');
  await step(native);
  return made;
};

test('enabling asks twice and accepts any characters and length', async () => {
  for (const passcode of ['1', 'abc-!? xyz', 'a'.repeat(80)]) {
    const { ask, asked } = asking([passcode, passcode]);
    assert.deepEqual(await calls(await enableStep(ask, titles)), [['createPin', passcode]]);
    assert.deepEqual(asked, ['next', 'confirm']);
  }
});

test('a mismatch, an empty entry or a cancel changes nothing', async () => {
  assert.equal(await enableStep(asking(['a', 'b']).ask, titles), 'mismatch');
  assert.equal(await enableStep(asking(['']).ask, titles), 'cancelled');
  assert.equal(await changeStep(asking([]).ask, titles), 'cancelled');
  assert.equal(await disableStep(asking([null]).ask, titles), 'cancelled');
});

test('every change to an existing lock needs the current passcode', async () => {
  assert.deepEqual(await calls(await changeStep(asking(['old', 'new', 'new']).ask, titles)), [['changePin', 'old', 'new']]);
  assert.deepEqual(await calls(await disableStep(asking(['old']).ask, titles)), [['disablePin', 'old']]);
  assert.deepEqual(await calls(await biometricStep(asking(['old']).ask, titles, true)), [['setBiometric', true, 'old']]);
  assert.deepEqual(await calls(await idleStep(asking(['old']).ask, titles, 60)), [['setIdle', 60, 'old']]);
  assert.deepEqual(await calls(await unlockStep(asking(['old']).ask, 'pin')), [['unlockPin', 'old']]);
});

test('the native check refuses only an empty passcode', () => {
  const vault = readFileSync(new URL('../modules/tidyin-files/ios/PinVault.swift', import.meta.url), 'utf8');
  assert.match(vault, /private func valid\(_ pin: String\) -> Bool \{\s*!pin\.isEmpty\s*\}/);
});
