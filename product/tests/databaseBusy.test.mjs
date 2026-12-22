import assert from 'node:assert/strict';
import test from 'node:test';

import { isDatabaseBusy, retryWhenBusy, waitWhenBusy } from '../src/databaseBusy.ts';

const locked = () => new Error('Error code 5: database is locked');
const now = () => Promise.resolve();

test('a write refused because another is running is asked again', async () => {
  let calls = 0;
  assert.equal(await retryWhenBusy(async () => { if (++calls < 3) throw locked(); return 'done'; }, 30, now), 'done');
  assert.equal(calls, 3);
});

test('other failures and an endless lock are reported', async () => {
  let calls = 0;
  await assert.rejects(retryWhenBusy(async () => { calls++; throw new Error('constraint failed'); }, 30, now));
  assert.equal(calls, 1);
  await assert.rejects(retryWhenBusy(async () => { throw locked(); }, 4, now), /locked/);
  assert.equal(isDatabaseBusy('database is locked'), false);
});

test('a connection keeps its own this while waiting', async () => {
  const db = { busy: 1, async runAsync(value) { if (this.busy--) throw locked(); return value; } };
  for (const name of ['execAsync', 'getFirstAsync', 'getAllAsync', 'withExclusiveTransactionAsync']) db[name] = async () => null;
  waitWhenBusy(db);
  assert.equal(await db.runAsync('row'), 'row');
});
