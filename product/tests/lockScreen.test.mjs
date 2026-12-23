import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { autoBiometric } from '../src/lockFlows.ts';

test('face authentication starts once each time the app comes to the front', () => {
  let asked = 0;
  const onState = autoBiometric(() => { asked++; });
  onState('background');
  assert.equal(asked, 0);
  onState('active');
  // The system sheet itself makes the app inactive and then active again.
  onState('inactive');
  onState('active');
  assert.equal(asked, 1);
  onState('background');
  onState('active');
  assert.equal(asked, 2);
});

test('the lock screen shows the bare folder mark and a field with its button inside', async () => {
  const source = await readFile(new URL('../src/security.tsx', import.meta.url), 'utf8');
  const screen = source.slice(source.indexOf('function LockScreen()'));
  assert.match(screen, /dark \? require\('\.\.\/assets\/lock-mark-dark\.png'\) : require\('\.\.\/assets\/lock-mark-light\.png'\)/);
  assert.match(screen, /<TextInput[\s\S]*secureTextEntry/);
  assert.match(screen, /onSubmitEditing/);
  // The field is only drawn once it can be typed into, so it takes the focus.
  assert.match(screen, /secureTextEntry autoFocus\r?\n/);
  assert.match(screen, /autoBiometric\(/);
  // Empty field: Face ID. Typed: the arrow that sends it.
  assert.match(screen, /const faceId = biometric && !passcode;/);
  assert.match(screen, /name=\{faceId \? 'faceid' : 'arrow\.right\.circle\.fill'\}/);
  assert.doesNotMatch(screen, /title=\{text\.(unlock|biometric)\}|text\.security\}|lock\.fill|usePasscodePrompt/);
});

test('the system name is used on the iPhone and a neutral word elsewhere', async () => {
  const labels = await readFile(new URL('../src/labels.ts', import.meta.url), 'utf8');
  const catalog = JSON.parse(await readFile(new URL('../src/localization.generated.json', import.meta.url), 'utf8'));
  assert.equal(catalog.ja.biometric, 'Face ID');
  assert.equal(catalog.ja.biometricOther, '生体認証');
  assert.equal(catalog.ja.allowBiometricOther, '生体認証を許可');
  assert.match(labels, /Platform\.OS === 'ios' \? labels\s*: \{ \.\.\.labels, biometric: labels\.biometricOther, allowBiometric: labels\.allowBiometricOther \}/);
});

test('the lock is turned on and off with the same switch row as playback', async () => {
  const [security, playback] = await Promise.all(['../app/security.tsx', '../app/playback.tsx']
    .map((path) => readFile(new URL(path, import.meta.url), 'utf8')));
  assert.match(security, /<SwitchRow title=\{text\.enableLock\} value=\{state\.enabled\}/);
  assert.match(security, /enabled \? enableStep\(ask, titles\) : disableStep\(ask, titles\)/);
  assert.match(playback, /<SwitchRow /);
});

test('a switch beside its label is centred in the row', async () => {
  // React Native gives Switch alignSelf flex-start, which wins over the row's alignItems.
  for (const path of ['../src/ui.tsx', '../src/LibrarySortPopover.tsx']) {
    const source = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.match(source, /<Switch style=\{styles\.switch\}/, path);
    assert.match(source, /switch: \{ alignSelf: 'center' \}/, path);
  }
});
