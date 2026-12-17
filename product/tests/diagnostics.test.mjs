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
    ['import', 'stage', 'type', 13],
    ['extract', 'decode', 'unknown', null],
    ['move', 'inspect', 'error', null],
  ]);
});
