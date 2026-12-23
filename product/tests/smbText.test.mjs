import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { smbFailureText } from '../src/smbText.ts';

const labels = JSON.parse(await readFile(new URL('../src/localization.generated.json', import.meta.url), 'utf8'));
const module = await readFile(new URL('../modules/tidyin-files/ios/SmbLink.swift', import.meta.url), 'utf8');

test('every reason the native side can give has its own words in both languages', () => {
  const reasons = new Set([...module.matchAll(/SmbFailure\("([a-zA-Z]+)"/g)].map((match) => match[1]));
  reasons.delete('cancelled');
  assert.ok(reasons.size >= 10);
  for (const language of ['ja', 'en']) {
    for (const reason of reasons) {
      const shown = smbFailureText({ reason, code: '' }, labels[language]);
      assert.ok(shown, reason);
      if (reason !== 'unknown') assert.notEqual(shown, labels[language].smbErrorUnknown, reason);
    }
  }
});

test('the code is added under the advice, and a cancel says nothing', () => {
  assert.equal(smbFailureText({ reason: 'auth', code: '0xC000006D' }, labels.ja),
    'ユーザー名かパスワードが違います。\nエラーコード: 0xC000006D');
  assert.equal(smbFailureText({ reason: 'cancelled', code: '' }, labels.ja), '');
});

// The focus effects of both screens depend on it: a new function each render looped for ever.
test('the folder screens get one clearFailure for their whole life', async () => {
  const hook = await readFile(new URL('../src/useManagedFolderSwitch.ts', import.meta.url), 'utf8');
  assert.match(hook, /const clearFailure = useCallback\(\(\) => setFailure\(null\), \[\]\);/);
});

// Connecting can take many seconds and sends no progress of its own.
test('a choice that talks to a server shows progress from the start', async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
  assert.match(await read('../src/useManagedFolderSwitch.ts'), /if \(share\) \{ setOptimizationCancellable\(true\); setOptimization\(\{ step: share\.step, server: share\.server \}\); \}/);
  assert.match(await read('../app/smb.tsx'), /manageShare\([^)]*\), \{ server: host \}\)/);
  assert.match(await read('../app/folders.tsx'), /entry\.kind === 'smb' \? \{ server: entry\.server \?\? '', step: 'connect' \}/);
});

test('a failure says which part of connecting it happened in', () => {
  assert.equal(smbFailureText({ reason: 'auth', code: '', step: 'signin' }, labels.ja),
    '「サインイン中」で失敗しました。\nユーザー名かパスワードが違います。');
  assert.equal(smbFailureText({ reason: 'auth', code: '', step: '' }, labels.ja), 'ユーザー名かパスワードが違います。');
  assert.equal(smbFailureText({ reason: 'cancelled', code: '', step: 'connect' }, labels.ja), '');
});

test('the steps the native side reports are the ones the window knows, in the same order', async () => {
  const reported = [...new Set([...module.matchAll(/enter\("([a-z]+)"\)/g)].map((match) => match[1]))];
  assert.deepEqual(reported.sort(), ['connect', 'read', 'signin']);
  const window = await readFile(new URL('../src/FolderOptimizationModal.tsx', import.meta.url), 'utf8');
  assert.match(window, /\['connect', 'signin', 'read'\]/);
  for (const key of ['smbStepConnect', 'smbStepSignin', 'smbStepRead']) {
    assert.ok(labels.ja[key] && labels.en[key], key);
  }
});

// Choosing the folder is offered only inside a share, and never while a request is running.
test('the folder is chosen only inside a share and not while busy', async () => {
  const screen = await readFile(new URL('../app/smb.tsx', import.meta.url), 'utf8');
  assert.match(screen, /step\.at === 'folders' (&&|\?)[\s\S]{0,200}?use\(step\.share, step\.path\)/);
  assert.match(screen, /disabled=\{busy \|\| incomplete\}/);
  assert.equal(screen.match(/use\(step\.share, step\.path\)/g).length, 1);
});

// The field starts as smb://, so the address sent must not carry it.
test('the server field starts with smb:// and the address is sent without it', async () => {
  const screen = await readFile(new URL('../app/smb.tsx', import.meta.url), 'utf8');
  assert.match(screen, /useState\('smb:\/\/'\)/);
  const [, source, flags] = screen.match(/server\.trim\(\)\.replace\(\/(.+?)\/([a-z]*), ''\)/);
  const strip = (value) => value.replace(new RegExp(source, flags), '');
  assert.equal(strip('smb://'), '');
  assert.equal(strip('smb://192.168.0.2'), '192.168.0.2');
  assert.equal(strip('smb://smb://pc'), 'pc');
  assert.equal(strip('pc'), 'pc');
});
