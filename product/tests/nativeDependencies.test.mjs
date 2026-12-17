import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadProject, satisfies, validateNativeDependencies } from '../scripts/check-native-dependencies.mjs';

const original = loadProject();
const swift = 'modules/tidyin-files/ios/Monetization.swift';
const podspec = 'modules/tidyin-files/ios/TidyinFiles.podspec';
const bridge = 'modules/tidyin-files/ios/engines/TidyinRARBridge.podspec';
const changed = (file, from, to) => {
  const files = new Map(original);
  assert.ok(files.get(file).includes(from), 'fixture replacement must match');
  files.set(file, files.get(file).replace(from, to));
  return files;
};

test('current native declarations match the recorded upstream specs', () => {
  assert.deepEqual(validateNativeDependencies(original), []);
});

test('the exact CI #19 import error is rejected by the actual command', () => {
  const files = changed(swift, 'import UserMessagingPlatform', 'import GoogleUserMessagingPlatform');
  const temp = mkdtempSync(path.join(os.tmpdir(), 'tidyin-native-check-'));
  try {
    for (const [name, source] of files) {
      const target = path.join(temp, name);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, source);
    }
    const script = fileURLToPath(new URL('../scripts/check-native-dependencies.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [script, '--root', temp], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /GoogleUserMessagingPlatform.*正式名 UserMessagingPlatform/);
    assert.match(result.stderr, /Monetization\.swift:\d+/);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('missing direct dependencies and incorrect pinned versions are rejected', () => {
  const missing = changed(podspec, "  s.dependency 'GoogleUserMessagingPlatform', '= 3.1.0'\n", '');
  assert.match(validateNativeDependencies(missing).join('\n'), /Pod 依存の定義がありません GoogleUserMessagingPlatform/);
  const version = changed(podspec, "'= 3.1.0'", "'= 2.0.0'");
  assert.match(validateNativeDependencies(version).join('\n'), /依存版が不一致です GoogleUserMessagingPlatform/);
});

test('unknown imports, missing local pods and altered upstream snapshots are rejected', () => {
  const unknown = changed(swift, 'import UserMessagingPlatform', 'import UnknownFramework');
  assert.match(validateNativeDependencies(unknown).join('\n'), /Swift モジュールが不明です UnknownFramework/);
  const missing = changed(bridge, "'TidyinUnRAR'", "'MissingArchivePod'");
  assert.match(validateNativeDependencies(missing).join('\n'), /依存先が未登録です MissingArchivePod/);
  const tampered = changed('native-podspecs/GoogleUserMessagingPlatform-3.1.0.podspec.json', '3.1.0', '2.0.0');
  assert.match(validateNativeDependencies(tampered).join('\n'), /チェックサムが不一致/);
});

test('upstream transitive version requirements and local registration are checked', () => {
  const registry = changed(podspec, "'= 13.13.0'", "'= 13.12.0'");
  assert.match(validateNativeDependencies(registry).join('\n'), /依存版が不一致です Google-Mobile-Ads-SDK/);
  const plugin = changed('withArchivePods.js', '../modules/tidyin-files/ios/engines/TidyinUnRAR.podspec', '../modules/missing.podspec');
  assert.match(validateNativeDependencies(plugin).join('\n'), /Pod 登録先が不正です TidyinUnRAR/);
  const unregistered = changed('app.json', '"./withArchivePods"', '"./anotherPlugin"');
  assert.match(validateNativeDependencies(unregistered).join('\n'), /withArchivePods の登録がありません/);
  assert.equal(satisfies('1.9.0', '>= 1.1'), true);
  assert.equal(satisfies('2.0.0', '~> 1.2'), false);
  assert.equal(satisfies('1.3.0', '~> 1.2.3'), false);
});
