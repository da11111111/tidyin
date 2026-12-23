// Runs the real opening flow against SQLite; only the native module is replaced.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const native = `
export const observeFile = (...args) => globalThis.tidyinNative.observeFile(...args);
export const openScopedMedia = (...args) => globalThis.tidyinNative.openScopedMedia(...args);
export const getCoverImage = async () => null;
`;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './rootFiles') return { url: 'data:text/javascript,' + encodeURIComponent(native), shortCircuit: true };
    if (/^\.\.?\//.test(specifier) && !/\.[a-z]+$/.test(specifier)) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});
const target = process.env.TIDYIN_OPEN_MODULE ?? '../src/openLibraryMedia.ts';
const { openLibraryMedia } = await import(target);
const { migrate } = await import('../src/database.ts');
const { recordDirectoryListing } = await import('../src/directoryRegistration.ts');
const { getPlaybackHistory, getFavorites } = await import('../src/mediaIndex.ts');

const video = (number) => `1:${number}:900:500:0:600:0`;

async function library(t, results, { identity = (value) => value } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const query = {
    execAsync: async (sql) => sqlite.exec(sql),
    getFirstAsync: async (sql, ...args) => sqlite.prepare(sql).get(...args) ?? null,
    getAllAsync: async (sql, ...args) => sqlite.prepare(sql).all(...args),
    runAsync: async (sql, ...args) => sqlite.prepare(sql).run(...args),
  };
  const db = { ...query, async withExclusiveTransactionAsync(work) {
    sqlite.exec('BEGIN EXCLUSIVE;');
    try { await work(query); sqlite.exec('COMMIT;'); }
    catch (error) { sqlite.exec('ROLLBACK;'); throw error; }
  } };
  await migrate(db);
  const names = ['a.mp4', 'b.mp4', 'c.jpg'];
  await recordDirectoryListing(db, { rootId: 'root', label: 'Root', entries: names.map((name, index) => (
    { name, kind: name.endsWith('jpg') ? 'photo' : 'video', stableIdentity: video(index) })) }, []);
  const entries = names.map((name, index) => (
    { path: name, kind: name.endsWith('jpg') ? 'photo' : 'video', identity: identity(video(index)) }));
  const opened = [];
  globalThis.tidyinNative = {
    observeFile: async (_root, path) => ({ state: 'present', fingerprint: entries.find((entry) => entry.path === path).identity }),
    openScopedMedia: async (_root, path, _identity, isVideo, resumeMs, options) => {
      opened.push({ path, isVideo, resumeMs, options });
      return results.shift();
    },
  };
  const open = (path) => openLibraryMedia(db, {
    ...entries.find((entry) => entry.path === path), rootId: 'root', dismissTitle: 'x', favoriteTitle: 'f', coverTitle: 'c',
  }, entries);
  const history = async () => (await getPlaybackHistory(db, 'root', 30)).map((row) => [row.name, row.position_ms]);
  return { db, open, opened, history };
}

const closed = (extra) => ({ status: 'closed', fullscreen: false, ...extra });

test('closing a video records it in the history', async (t) => {
  const { open, history } = await library(t, [closed({ positionMs: 4000, durationMs: 9000, completed: false })]);
  assert.equal(await open('a.mp4'), true);
  assert.deepEqual(await history(), [['a.mp4', 4000]]);
});

test('a video watched for no time is still recorded', async (t) => {
  const { open, history } = await library(t, [closed({ positionMs: 0, durationMs: 9000 })]);
  await open('a.mp4');
  assert.deepEqual(await history(), [['a.mp4', 0]]);
});

test('reopening resumes from the recorded position', async (t) => {
  const { open, opened } = await library(t, [closed({ positionMs: 4000, durationMs: 9000 }), closed({})]);
  await open('a.mp4');
  await open('a.mp4');
  assert.equal(opened[1].resumeMs, 4000);
});

test('swiping to the next video in the installed viewer records both', async (t) => {
  const { open, opened, history } = await library(t, [
    closed({ positionMs: 1000, durationMs: 9000, action: 'next' }), closed({ positionMs: 2000, durationMs: 9000 })]);
  await open('a.mp4');
  assert.deepEqual(opened.map((call) => call.path), ['a.mp4', 'b.mp4']);
  assert.deepEqual((await history()).sort(), [['a.mp4', 1000], ['b.mp4', 2000]]);
});

test('history survives a share that reports other device and file numbers', async (t) => {
  const { open, history } = await library(t, [closed({ positionMs: 4000, durationMs: 9000 })],
    { identity: (value) => value.replace(/^1:\d+/, '7:0') });
  await open('a.mp4');
  assert.deepEqual(await history(), [['a.mp4', 4000]]);
});

test('favoriting a photo from the viewer lists it', async (t) => {
  const { db, open } = await library(t, [closed({ action: 'favorite', photoIndex: 0 })]);
  assert.equal(await open('c.jpg'), true);
  assert.deepEqual((await getFavorites(db, 'root', 10)).map((row) => row.name), ['c.jpg']);
});

test('a later read with other numbers keeps favorites on the same entry', async (t) => {
  const { db, open } = await library(t, [closed({ action: 'favorite', photoIndex: 0 })]);
  await open('c.jpg');
  await recordDirectoryListing(db, { rootId: 'root', label: 'Root', entries: ['a.mp4', 'b.mp4', 'c.jpg'].map((name, index) => (
    { name, kind: name.endsWith('jpg') ? 'photo' : 'video', stableIdentity: `7:${index + 50}:900:500:0:600:0` })) }, []);
  assert.deepEqual((await getFavorites(db, 'root', 10)).map((row) => row.name), ['c.jpg']);
});

const { listPlaylist } = await import('../src/listPlaylist.ts');

test('a saved list is swiped in its own order, without folders', () => {
  const row = (relative_path, kind) => ({ relative_path, provider_id: relative_path, kind });
  assert.deepEqual(listPlaylist([row('c.jpg', 'photo'), row('dir', 'folder'), row('a.mp4', 'video'), row('n.txt', 'other')]),
    [{ path: 'c.jpg', identity: 'c.jpg', kind: 'photo' }, { path: 'a.mp4', identity: 'a.mp4', kind: 'video' }]);
});

test('swiping in the history moves to the next row and records both', async (t) => {
  const { db, opened, history } = await library(t, [
    closed({ positionMs: 1000, durationMs: 9000, mediaIndex: 1,
      playbacks: [{ index: 0, positionMs: 1000, durationMs: 9000 }, { index: 1, positionMs: 2000, durationMs: 9000 }] })]);
  const rows = ['b.mp4', 'a.mp4'].map((relative_path) => ({ relative_path, provider_id: video(relative_path === 'a.mp4' ? 0 : 1) }));
  await openLibraryMedia(db, { rootId: 'root', dismissTitle: 'x', ...listPlaylist(rows)[0] }, listPlaylist(rows));
  assert.deepEqual(JSON.parse(opened[0].options.mediaItems).map((item) => item.path), ['b.mp4', 'a.mp4']);
  assert.equal(opened[0].options.next, 'true');
  assert.deepEqual((await history()).sort(), [['a.mp4', 2000], ['b.mp4', 1000]]);
});

test('the history and favorites screens hand their whole list to the viewer', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const screen of ['history', 'favorites']) {
    const source = await readFile(new URL(`../app/${screen}.tsx`, import.meta.url), 'utf8');
    assert.match(source, /openLibraryMedia\(db, \{[\s\S]*?\}, listPlaylist\(rows\)\)/, screen);
  }
});
