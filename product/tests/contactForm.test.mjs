import assert from 'node:assert/strict';
import test from 'node:test';

import { contactLimits, sendContact } from '../src/contactForm.ts';

const environment = { appVersion: '1.0.0', osVersion: '26.0' };
const answer = (body, ok = true) => async () => ({ ok, json: async () => body });

test('sends only the typed text and versions, trimmed to the limits', async () => {
  let sent;
  const request = async (address, options) => { sent = JSON.parse(options.body); return { ok: true, json: async () => ({ ok: true }) }; };
  const input = { kind: 'bug', message: ` ${'a'.repeat(contactLimits.message + 5)} `, reply: ' me ' };
  assert.equal(await sendContact('https://example.invalid', input, environment, request), true);
  assert.equal(sent.message.length, contactLimits.message);
  assert.deepEqual(Object.keys(sent).sort(), ['appVersion', 'kind', 'message', 'osVersion', 'reply']);
  assert.equal(sent.reply, 'me');
});

test('a refusal, an error status or an empty message is not a success', async () => {
  const input = { kind: 'request', message: 'x', reply: '' };
  assert.equal(await sendContact('https://example.invalid', input, environment, answer({ ok: false })), false);
  assert.equal(await sendContact('https://example.invalid', input, environment, answer({ ok: true }, false)), false);
  assert.equal(await sendContact('https://example.invalid', { ...input, message: '  ' }, environment, answer({ ok: true })), false);
  assert.equal(await sendContact('', input, environment, answer({ ok: true })), false);
});
