import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { createLibraryEntryActions } from '../src/libraryEntryActions.ts';
import { saveItemsToPhotos, viewerSaveOptions } from '../src/photoSaving.ts';

const keys = ['selectItem', 'rename', 'move', 'extract', 'compress', 'addFavorite', 'setCover', 'delete', 'saveError',
  'mediaUnavailable', 'closeViewer', 'speed', 'cancel', 'saveToPhotos', 'photoSaving', 'photoSaved', 'photoSaveDenied',
  'photoSaveUnsupported', 'photoSaveNoSpace', 'photoSaveUnreadable', 'photoSaveFailed'];
const text = { ...Object.fromEntries(keys.map((key) => [key, key])), photoSavedSome: '{saved}/{total} {reason}' };
const items = (count) => Array.from({ length: count }, (_, at) => ({ path: `a/${at}.jpg`, identity: null, kind: 'photo' }));
const answers = (...results) => {
  const asked = [];
  return { asked, save: async (item) => { asked.push(item.path); return results[asked.length - 1] ?? 'saved'; } };
};
const flush = () => new Promise((resolve) => setImmediate(resolve));

test('says it saved only when every file did, and otherwise how many and why', async () => {
  assert.equal(await saveItemsToPhotos(items(2), answers().save, text), 'photoSaved');
  assert.equal(await saveItemsToPhotos(items(1), answers('unsupported').save, text), 'photoSaveUnsupported');
  const some = answers('saved', 'unreadable', 'saved');
  assert.equal(await saveItemsToPhotos(items(3), some.save, text), '2/3 photoSaveUnreadable');
  assert.equal(some.asked.length, 3);
});

test('a refused permission or a full device ends the run', async () => {
  for (const reason of ['denied', 'noSpace']) {
    const run = answers('saved', reason);
    assert.match(await saveItemsToPhotos(items(5), run.save, text), /^1\/5 photoSave/);
    assert.equal(run.asked.length, 2);
  }
});

test('a second request does nothing while one is running, and a thrown call frees it', async () => {
  let release;
  const first = saveItemsToPhotos(items(1), () => new Promise((resolve) => { release = resolve; }), text);
  assert.equal(await saveItemsToPhotos(items(1), answers().save, text), null);
  release('saved');
  assert.equal(await first, 'photoSaved');
  await assert.rejects(saveItemsToPhotos(items(1), async () => { throw new Error('bridge'); }, text));
  assert.equal(await saveItemsToPhotos(items(1), answers().save, text), 'photoSaved');
});

function menu(entry, saveToPhotos) {
  const events = [];
  return { events, actions: createLibraryEntryActions(entry, {
    entryActionServices: { saveToPhotos, reportException: () => {}, reportDiagnostic: () => {} },
    path: ['album'], listing: { status: 'complete', rootId: 'root', label: 'Library', entries: [entry] },
    files: [entry], text, selection: (value) => ({ name: value.name }), setNotice: (value) => events.push(value),
    inFlight: { current: false },
  }) };
}

test('the menu offers saving for photos and videos only, on a build that can', async () => {
  const saved = [];
  const save = async (...args) => { saved.push(args); return 'saved'; };
  const ids = (kind, service) => menu({ kind, name: 'x', stableIdentity: 'id' }, service).actions.actions.map(({ id }) => id);
  assert.ok(ids('photo', save).includes('save'));
  assert.ok(ids('video', save).includes('save'));
  for (const kind of ['folder', 'archive', 'other']) assert.ok(!ids(kind, save).includes('save'), kind);
  assert.ok(!ids('photo', undefined).includes('save'));
  const run = menu({ kind: 'video', name: 'clip.mp4', stableIdentity: 'id' }, save);
  run.actions.executeAction('save');
  await flush();
  assert.deepEqual(saved, [['root', { path: 'album/clip.mp4', identity: null, kind: 'video' }]]);
  assert.deepEqual(run.events, ['photoSaving', 'photoSaved']);
});

test('the viewer gets a word for every answer of the device', () => {
  const options = viewerSaveOptions(text);
  const native = readFileSync('modules/tidyin-files/ios/PhotoSaving.swift', 'utf8');
  const results = [...native.matchAll(/(?:return|tidyinGaveUp\()\s*"(\w+)"|default: return "(\w+)"/g)]
    .map((match) => match[1] ?? match[2]);
  assert.ok(results.length >= 6, results.join());
  for (const result of results) assert.ok(options['saveResult.' + result], result);
  assert.match(native, /requestAuthorization\(for: \.addOnly\)/);
  assert.match(readFileSync('app.json', 'utf8'), /NSPhotoLibraryAddUsageDescription/);
});
