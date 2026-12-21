import test from 'node:test';
import assert from 'node:assert/strict';
import { observeRuntimeErrors } from '../src/runtimeDiagnostics.ts';

function runtime() {
  const calls = [];
  const listeners = new Set();
  const original = (error, fatal) => calls.push(['handler', error, fatal]);
  let handler = original;
  const console = { error(...args) { calls.push(['console', ...args]); } };
  const originalConsole = console.error;
  const handlers = { getGlobalHandler: () => handler, setGlobalHandler: next => { handler = next; } };
  const rejections = {
    addEventListener: (_, fn) => listeners.add(fn),
    removeEventListener: (_, fn) => listeners.delete(fn),
  };
  return { calls, listeners, original, originalConsole, handlers, console, rejections };
}

test('captures errors and rejections while retaining the original handlers and restoring them', async () => {
  const env = runtime();
  const reports = [];
  const stop = observeRuntimeErrors(env, (...args) => reports.push(args));
  const error = new Error('private');
  env.handlers.getGlobalHandler()(error, true);
  env.console.error(error);
  assert.deepEqual(reports, [['runtime', 'fatal', error]]);
  assert.deepEqual(env.calls, [['handler', error, true], ['console', error]]);
  await Promise.resolve();
  const rejection = new Error('Uncaught (in promise, id: 3)');
  env.console.error(rejection);
  for (const listener of env.listeners) listener({ reason: 'private' });
  assert.equal(reports[1][1], 'unhandledRejection');
  assert.deepEqual(reports[2], ['runtime', 'unhandledRejection', 'private']);
  stop();
  assert.equal(env.handlers.getGlobalHandler(), env.original);
  assert.equal(env.console.error, env.originalConsole);
  assert.equal(env.listeners.size, 0);
});

test('reporting reentry and reporter failures do not interrupt the original handler', () => {
  const env = runtime();
  let count = 0;
  const stop = observeRuntimeErrors(env, () => {
    count++;
    env.console.error(new Error('reporter failure'));
    throw new Error('sink failure');
  });
  const error = new Error('failure');
  assert.doesNotThrow(() => env.handlers.getGlobalHandler()(error, false));
  assert.equal(count, 1);
  assert.deepEqual(env.calls.at(-1), ['handler', error, false]);
  stop();
});

test('a fatal error is still reported if console logged the same error first', () => {
  const env = runtime();
  const reports = [];
  const stop = observeRuntimeErrors(env, (...args) => reports.push(args));
  const error = new Error('private');
  env.console.error(error);
  env.handlers.getGlobalHandler()(error, true);
  assert.deepEqual(reports.map((entry) => entry[1]), ['consoleError', 'fatal']);
  stop();
});

test('cleanup does not replace handlers installed by another library', () => {
  const env = runtime();
  const stop = observeRuntimeErrors(env, () => {});
  const other = () => {};
  env.handlers.setGlobalHandler(other);
  env.console.error = other;
  stop();
  assert.equal(env.handlers.getGlobalHandler(), other);
  assert.equal(env.console.error, other);
});
