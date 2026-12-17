import assert from 'node:assert/strict';
import test from 'node:test';
import { checkRelease, requiredGates } from '../scripts/release-gates.mjs';

const complete = () => ({ version: 1, platform: 'ios', gates: requiredGates.map((id) =>
  ({ id, status: 'passed', date: '2026-12-17', evidence: 'spec/test.md' })) });
const exists = (path) => path === 'spec/test.md';
const today = '2026-12-17';

test('release gate accepts complete dated evidence', () => {
  assert.deepEqual(checkRelease(complete(), exists, today), []);
});
test('release gate rejects missing, duplicate, unverified and unsupported evidence', () => {
  const record = complete();
  record.gates.pop();
  record.gates.push({ ...record.gates[0] });
  record.gates[1].status = 'pending';
  record.gates[2].evidence = '';
  record.gates[3].date = '2026-02-30';
  record.gates[4].date = '2027-01-01';
  assert.equal(checkRelease(record, exists, today).length, 6);
});
test('release gate rejects invalid records and unknown IDs', () => {
  assert.equal(checkRelease(null, exists, today).length, 1);
  const record = complete();
  record.gates.push({ id: 'T99', status: 'passed' });
  assert.equal(checkRelease(record, exists, today).length, 1);
});
