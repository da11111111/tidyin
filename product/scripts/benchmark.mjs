import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';
import { fileIndexSchema } from '../src/fileIndexSchema.ts';
import { listVisible } from '../src/libraryOrder.ts';
import { searchLibrary } from '../src/searchLibrary.ts';

// Synthetic metadata only. No user files are read, written, or deleted.
const sizes = [100, 1000, 5000, 10000];
const rounds = 5;
const rootId = 'benchmark';

function fixture(count) {
  const directories = new Map([['', []]]);
  const rows = [];
  const add = (path, name, kind, sizeBytes = null) => {
    const key = path.join('/');
    const relative = [...path, name].join('/');
    const entry = { name, kind, stableIdentity: relative, sizeBytes, modifiedAt: 1700000000000 + rows.length, addedAt: 1700000000000 + rows.length };
    directories.get(key).push(entry);
    rows.push({ ...entry, relative, parent: key || null });
    if (kind === 'folder') directories.set(relative, []);
  };
  for (let group = 0; group < 5; group++) {
    const folder = `year-${group}`;
    add([], folder, 'folder');
    for (let album = 0; album < 4; album++) add([folder], `album-${album}`, 'folder');
  }
  for (let i = 0; i < count; i++) {
    const video = i % 4 === 0;
    add([`year-${i % 5}`, `album-${Math.floor(i / 5) % 4}`],
      `${video ? 'video' : 'photo'}-${i}.${video ? 'mp4' : 'jpg'}`,
      video ? 'video' : 'photo', video ? 5000000 + i : 100000 + i);
  }
  return { directories, rows };
}

async function measure(work) {
  const times = [];
  for (let i = 0; i < rounds; i++) {
    const start = performance.now();
    await work();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return Math.round(times[Math.floor(times.length / 2)] * 100) / 100;
}

async function run(count) {
  const { directories, rows } = fixture(count);
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys = ON');
    db.exec(fileIndexSchema);
    db.prepare('INSERT INTO roots VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(rootId, 'synthetic', 'benchmark', 'benchmark', 'active', 0, null);
    const insert = db.prepare(`INSERT INTO items
      (id,root_id,parent_id,kind,name,relative_path,size_bytes,modified_at,added_at,state,scan_generation)
      VALUES (?,?,?,?,?,?,?,?,?,'active',1)`);
    const start = performance.now();
    db.exec('BEGIN');
    for (const row of rows) insert.run(row.relative, rootId, row.parent, row.kind, row.name,
      row.relative, row.sizeBytes, row.modifiedAt, row.addedAt);
    db.exec('COMMIT');
    const seedMs = Math.round((performance.now() - start) * 100) / 100;
    assert.equal(db.prepare("SELECT count(*) AS n FROM items WHERE kind != 'folder'").get().n, count);
    const root = db.prepare("SELECT id FROM items WHERE root_id = ? AND parent_id IS NULL AND state = 'active' ORDER BY name");
    const search = db.prepare("SELECT id FROM items WHERE root_id = ? AND state = 'active' AND name LIKE ?");
    const entries = rows.filter((row) => row.kind !== 'folder');
    const rootMs = await measure(() => assert.equal(root.all(rootId).length, 5));
    const sqlSearchMs = await measure(() => assert.ok(search.all(rootId, '%photo-9%').length > 0));
    const sortMs = await measure(() => assert.equal(listVisible(entries, '',
      { field: 'name', descending: false, foldersFirst: true }, 'all').length, count));
    const treeSearchMs = await measure(async () => {
      const result = await searchLibrary(async (path) => ({ status: 'complete', label: 'benchmark', rootId,
        entries: directories.get(path.join('/')) ?? [] }), rootId, 'photo-9', new AbortController().signal);
      assert.equal(result.partial, false);
      assert.ok(result.matches.length > 0);
    });
    return { media: count, folders: rows.length - count, seedMs, rootMs, sqlSearchMs, sortMs, treeSearchMs };
  } finally { db.close(); }
}

const results = [];
for (const count of sizes) results.push(await run(count));
console.log(JSON.stringify({ platform: process.platform, arch: process.arch, node: process.version,
  rounds, timing: 'median milliseconds, except seedMs', rssMiB: Math.round(process.memoryUsage().rss / 1048576),
  results }, null, 2));
