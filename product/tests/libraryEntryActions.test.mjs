import assert from 'node:assert/strict';
import test from 'node:test';

import { createLibraryEntryActions } from '../src/libraryEntryActions.ts';

const labels = Object.fromEntries([
  'selectItem', 'rename', 'move', 'extract', 'compress', 'addFavorite', 'setCover', 'delete',
  'favoriteAdded', 'renameBlocked', 'saveError', 'mediaUnavailable', 'coverSaved', 'closeViewer', 'speed', 'cancel',
].map((key) => [key, key]));
const item = (kind, name, stableIdentity = 'identity') => ({ kind, name, stableIdentity });
const flush = () => new Promise((resolve) => setImmediate(resolve));

function fixture(entry, overrides = {}) {
  const events = [];
  const services = {
    favorite: async (...args) => { events.push(['favorite', ...args]); return true; },
    saveCover: async (...args) => { events.push(['cover', ...args]); return 'saved'; },
    openMedia: async (...args) => { events.push(['open', ...args]); return true; },
    reportException: (...args) => events.push(['exception', ...args]),
    reportDiagnostic: (...args) => events.push(['diagnostic', ...args]),
  };
  const context = {
    entryActionServices: services,
    path: ['album'],
    listing: { status: 'complete', rootId: 'root', label: 'Library', entries: [entry] },
    files: [entry], text: labels,
    selection: (value) => value.stableIdentity ? {
      rootId: 'root', path: ['album'], name: value.name, expectedIdentity: value.stableIdentity, kind: value.kind,
    } : null,
    setFilter: (...args) => events.push(['filter', ...args]),
    setMoving: (...args) => events.push(['moving', ...args]),
    setNotice: (...args) => events.push(['notice', ...args]),
    requestRename: (...args) => events.push(['rename', ...args]),
    requestExtract: (...args) => events.push(['extract', ...args]),
    requestTrash: (...args) => events.push(['trash', ...args]),
    requestZip: (...args) => events.push(['zip', ...args]),
    toggleSelection: (...args) => events.push(['select', ...args]),
    inFlight: { current: false },
    rememberMedia: (...args) => events.push(['remember', ...args]),
    beginMediaReturn: (...args) => events.push(['return', ...args]),
    ...overrides,
  };
  return { events, services, context, actions: createLibraryEntryActions(entry, context) };
}

test('offers only supported actions and preserves cover availability without an index', () => {
  const ids = (actions) => actions.actions.map(({ id }) => id);
  assert.deepEqual(ids(fixture(item('folder', 'album')).actions), ['select', 'rename', 'move', 'compress', 'favorite', 'delete']);
  assert.deepEqual(ids(fixture(item('archive', 'part.R02')).actions), ['select', 'rename', 'move', 'extract', 'delete']);
  assert.deepEqual(ids(fixture(item('archive', 'file.txt')).actions), ['select', 'rename', 'move', 'delete']);
  const unavailable = fixture(item('photo', 'photo.jpg', null));
  assert.ok(unavailable.actions.actions.find(({ id }) => id === 'cover'));
  assert.ok(unavailable.actions.actions.find(({ id }) => id === 'favorite').disabled);
  unavailable.actions.executeAction('delete');
  unavailable.actions.executeAction('favorite', 42);
  assert.deepEqual(unavailable.events, []);
  const root = fixture(item('video', 'video.mp4'), { path: [] });
  assert.ok(!ids(root.actions).includes('cover'));
});

test('dispatches commands with the verified selection and rechecks it at execution', () => {
  const entry = item('folder', 'album');
  const { actions, context, events } = fixture(entry);
  const target = context.selection(entry);
  actions.executeAction('select');
  actions.executeAction('rename');
  actions.executeAction('move');
  actions.executeAction('compress');
  actions.executeAction('delete');
  assert.deepEqual(events, [
    ['select', entry], ['rename', entry], ['filter', 'all'], ['moving', [target]], ['zip', [target]], ['trash', [target]],
  ]);
  // Simulate identity becoming unavailable before a destructive action.
  let currentTarget = target;
  const stale = fixture(entry, { selection: () => currentTarget });
  currentTarget = null;
  stale.actions.executeAction('delete');
  stale.actions.executeAction('compress');
  assert.deepEqual(stale.events, []);
});

test('reports rejected favorites and cover saves and never writes without identity', async () => {
  const favorite = fixture(item('photo', 'photo.jpg'));
  favorite.services.favorite = async () => { throw new Error('database'); };
  favorite.actions.executeAction('favorite', 123);
  await flush();
  assert.equal(favorite.events[0][0], 'exception');
  assert.deepEqual(favorite.events[0].slice(1, 3), ['index', 'favorite']);
  assert.deepEqual(favorite.events[1], ['notice', 'saveError']);

  const noIdentity = fixture(item('photo', 'photo.jpg', null));
  noIdentity.actions.executeAction('cover');
  assert.deepEqual(noIdentity.events, [['diagnostic', 'albumCover', 'sourceUnavailable'], ['notice', 'mediaUnavailable']]);

  const failed = fixture(item('photo', 'photo.jpg'));
  failed.services.saveCover = async () => 'saveFailed';
  failed.actions.executeAction('cover');
  await flush();
  assert.deepEqual(failed.events, [['notice', ''], ['notice', 'saveError']]);

  const rejected = fixture(item('photo', 'photo.jpg'));
  rejected.services.saveCover = async () => { throw new Error('write'); };
  rejected.actions.executeAction('cover');
  await flush();
  assert.deepEqual(rejected.events[1].slice(0, 3), ['exception', 'index', 'saveCover']);
  assert.deepEqual(rejected.events[2], ['notice', 'saveError']);
});

test('saves a photo cover with the current root and identity', async () => {
  const { actions, events } = fixture(item('photo', 'photo.jpg', 'photo-id'));
  actions.executeAction('cover');
  await flush();
  assert.deepEqual(events, [
    ['notice', ''],
    ['cover', { rootId: 'root', rootLabel: 'Library', path: 'album/photo.jpg', identity: 'photo-id', kind: 'photo', frameMs: null }],
    ['notice', 'coverSaved'],
  ]);
});

test('opens video cover in the viewer and releases in-flight state on failure', async () => {
  const video = item('video', 'movie.mp4', 'video-id');
  const nested = { ...item('photo', 'image.jpg', 'photo-id'), parentPath: ['other'] };
  const { actions, context, services, events } = fixture(video, { files: [video, nested] });
  let rejectOpen;
  let source;
  let playlist;
  services.openMedia = (providedSource, providedPlaylist) => {
    source = providedSource;
    playlist = providedPlaylist;
    return new Promise((_, reject) => { rejectOpen = reject; });
  };
  actions.executeAction('cover');
  assert.equal(context.inFlight.current, true);
  assert.equal(source.autoPlay, true);
  assert.equal(source.identity, 'video-id');
  assert.deepEqual(playlist, [
    { path: 'album/movie.mp4', identity: 'video-id', kind: 'video' },
    { path: 'other/image.jpg', identity: 'photo-id', kind: 'photo' },
  ]);
  source.onViewed(playlist[1]);
  assert.equal(events.at(-1)[0], 'remember');
  actions.playMedia();
  rejectOpen(new Error('viewer'));
  await flush();
  assert.equal(context.inFlight.current, false);
  assert.deepEqual(events.at(-2).slice(0, 3), ['exception', 'index', 'coverPlayback']);
  assert.deepEqual(events.at(-1), ['notice', 'mediaUnavailable']);
});

test('a share offers favorites and compressing, but no selecting, renaming, moving or deleting', () => {
  const { actions, events } = fixture(item('folder', 'album'), { readOnly: true });
  const disabled = Object.fromEntries(actions.actions.map((action) => [action.id, !!action.disabled]));
  assert.deepEqual(disabled, { select: true, rename: true, move: true, compress: false, favorite: false, delete: true });
  for (const id of ['select', 'rename', 'move', 'delete']) actions.executeAction(id);
  assert.deepEqual(events, []);
});
