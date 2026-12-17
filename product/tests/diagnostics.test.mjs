import test from 'node:test';
import assert from 'node:assert/strict';
import { reportDiagnostic, setDiagnosticSink } from '../src/diagnostics.ts';
test('diagnostics accepts safe labels and never propagates sink errors', () => {
  const seen = [];
  setDiagnosticSink((...args) => seen.push(args));
  reportDiagnostic('import', 'publish');
  reportDiagnostic('/private/path', 'publish');
  assert.deepEqual(seen, [['import', 'publish']]);
  setDiagnosticSink(() => { throw new Error('sink'); });
  assert.doesNotThrow(() => reportDiagnostic('move', 'inspect'));
});
