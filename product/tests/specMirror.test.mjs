import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { compareSpecMirror, syncSpecMirror } from '../scripts/sync-spec-mirror.mjs';

function withDirectories(callback) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tidyin-spec-mirror-'));
  const source = path.join(root, 'canonical');
  const destination = path.join(root, 'mirror');
  mkdirSync(source);
  try { callback({ root, source, destination }); }
  finally { rmSync(root, { recursive: true, force: true }); }
}

test('正本から安全に新規ファイルを同期して一致を確認する', () => {
  withDirectories(({ source, destination }) => {
    mkdirSync(path.join(source, 'addenda'));
    writeFileSync(path.join(source, 'INDEX.md'), 'canonical');
    writeFileSync(path.join(source, 'addenda', 'approved.md'), 'approved');
    const result = syncSpecMirror(source, destination);
    assert.deepEqual(result.errors, []);
    assert.equal(readFileSync(path.join(destination, 'addenda', 'approved.md'), 'utf8'), 'approved');
    assert.deepEqual(compareSpecMirror(source, destination).errors, []);
  });
});

test('正本との内容不一致と余分なファイルを検出し自動削除しない', () => {
  withDirectories(({ source, destination }) => {
    writeFileSync(path.join(source, 'INDEX.md'), 'canonical');
    syncSpecMirror(source, destination);
    writeFileSync(path.join(destination, 'INDEX.md'), 'edited');
    writeFileSync(path.join(destination, 'old.md'), 'keep');
    const result = compareSpecMirror(source, destination);
    assert.equal(result.errors.length, 2);
    assert.ok(result.errors.some((error) => error.includes('内容が正本と異なります')));
    assert.ok(result.errors.some((error) => error.includes('正本にないミラーファイル')));
    assert.equal(readFileSync(path.join(destination, 'old.md'), 'utf8'), 'keep');
  });
});

test('既存の異なる内容は既定で上書きせず、明示指定でのみ更新する', () => {
  withDirectories(({ source, destination }) => {
    writeFileSync(path.join(source, 'REQUIREMENTS.md'), 'canonical');
    mkdirSync(destination);
    writeFileSync(path.join(destination, 'REQUIREMENTS.md'), 'local content');
    const safeResult = syncSpecMirror(source, destination);
    assert.match(readFileSync(path.join(destination, 'REQUIREMENTS.md'), 'utf8'), /local content/);
    assert.ok(safeResult.errors.some((error) => error.includes('内容が正本と異なります')));
    const overwriteResult = syncSpecMirror(source, destination, false, true);
    assert.deepEqual(overwriteResult.errors, []);
    assert.match(readFileSync(path.join(destination, 'REQUIREMENTS.md'), 'utf8'), /canonical/);
  });
});
