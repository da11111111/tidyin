import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { migrate } from '../src/database.ts';
import { readDirectoryIndexRevision } from '../src/directoryIndexRevision.ts';

// Without a fixed join order SQLite scanned every item of the root once per
// level, which took minutes on a large library.
test('a subtree walk looks up children by parent', async (t) => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const plans = [];
  const query = {
    execAsync: async (sql) => sqlite.exec(sql),
    getFirstAsync: async (sql, ...args) => sqlite.prepare(sql).get(...args),
    getAllAsync: async (sql, ...args) => {
      plans.push(...sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args).map(({ detail }) => detail));
      return sqlite.prepare(sql).all(...args);
    },
    runAsync: async (sql, ...args) => sqlite.prepare(sql).run(...args),
  };
  await migrate({ ...query, withExclusiveTransactionAsync: async (work) => work(query) });
  plans.length = 0;
  await readDirectoryIndexRevision(query, 'root', [], null);
  assert.equal(plans.some((detail) => /child .*items_parent \(root_id=\? AND parent_id=\?/.test(detail)), true, plans.join('\n'));
});
