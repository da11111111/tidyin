import test from 'node:test';
import assert from 'node:assert/strict';
import { reportDiagnostic, reportException, setDiagnosticSink } from '../src/diagnostics.ts';
test('diagnostics accepts safe labels and never propagates sink errors', () => {
  const seen = [];
  setDiagnosticSink((...args) => seen.push(args));
  reportDiagnostic('import', 'publish');
  reportDiagnostic('/private/path', 'publish');
  assert.deepEqual(seen, [['import', 'publish', 'unspecified', null]]);
  setDiagnosticSink(() => { throw new Error('sink'); });
  assert.doesNotThrow(() => reportDiagnostic('move', 'inspect'));
});

test('diagnostics preserve error categories and numeric codes without private messages', () => {
  const seen = [];
  setDiagnosticSink((...args) => seen.push(args));
  const failure = Object.assign(new TypeError('/private/photo.jpg'), { code: 13 });
  reportException('import', 'stage', failure);
  reportException('extract', 'decode', { message: '/private/token', code: 'SECRET' });
  reportDiagnostic('move', 'inspect', 'error', Infinity);
  assert.deepEqual(seen, [
    ['import', 'stage', 'type', 13, { reason: 'invalid' }],
    ['extract', 'decode', 'unknown', null, { reason: 'unknown' }],
    ['move', 'inspect', 'error', null],
  ]);
});

test('safe causes and known app locations are retained without messages or private paths', () => {
  const seen = [];
  setDiagnosticSink((...args) => seen.push(args));
  const failure = new Error('private /Users/secret/file');
  failure.cause = new Error('Permission denied /private/credentials');
  failure.stack = 'Error: private /Users/secret/file\n at read (http://192.168.1.2/src/libraryRefresh.ts:42:3)';
  reportException('library', 'read', failure);
  assert.deepEqual(seen[0], ['library', 'read', 'error', null,
    { reason: 'permission', source: 'src/libraryRefresh', line: 42 }]);
  assert.doesNotMatch(JSON.stringify(seen), /192\.168|credentials|Users|secret/);
  failure.stack = 'at /src/PrivateSecret.ts:9:3';
  reportException('library', 'read', failure);
  assert.equal(seen[1][4].source, undefined);
  reportException('library', 'read', { code: 'EACCES', message: '/private/credentials' });
  assert.equal(seen[2][4].reason, 'permission');
  assert.doesNotMatch(JSON.stringify(seen), /credentials/);
});

test('hostile error getters and cyclic causes cannot break operations', () => {
  const seen = [];
  setDiagnosticSink((...args) => seen.push(args));
  const failure = new Error('unknown');
  failure.cause = failure;
  assert.doesNotThrow(() => reportException('test', 'cycle', failure));
  const hostile = Object.defineProperty({}, 'code', { get() { throw new Error('private'); } });
  assert.doesNotThrow(() => reportException('test', 'getter', hostile));
  assert.equal(seen.length, 2);
  assert.doesNotMatch(JSON.stringify(seen), /private/);
});
