import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const product = fileURLToPath(new URL('../', import.meta.url));

test('a real local push is blocked on failure and succeeds after correction', () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'tidyin-hook-test-'));
  const repo = path.join(temp, 'repo'), remote = path.join(temp, 'remote.git');
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(temp, 'empty-config') };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_') &&
    !['GIT_CONFIG_NOSYSTEM', 'GIT_CONFIG_GLOBAL'].includes(key)) delete env[key];
  function git(args, cwd = repo) {
    return spawnSync('git', args, { cwd, env, encoding: 'utf8' });
  }
  function ok(args, cwd = repo) {
    const result = git(args, cwd);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  try {
    mkdirSync(repo);
    writeFileSync(env.GIT_CONFIG_GLOBAL, '');
    ok(['init', '--bare', remote], temp);
    ok(['init', '-b', 'main'], repo);
    for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.invalid'],
      ['commit.gpgsign', 'false'], ['core.hooksPath', '.githooks']]) ok(['config', '--local', key, value]);
    mkdirSync(path.join(repo, '.githooks'));
    mkdirSync(path.join(repo, 'product/scripts'), { recursive: true });
    const hook = path.join(repo, '.githooks/pre-push');
    copyFileSync(path.join(product, '../.githooks/pre-push'), hook);
    chmodSync(hook, 0o755);
    copyFileSync(path.join(product, 'scripts/pre-push.mjs'), path.join(repo, 'product/scripts/pre-push.mjs'));
    const check = path.join(repo, 'product/scripts/build-preflight.mjs');
    writeFileSync(check, 'process.exitCode = 1;\n');
    ok(['add', '.']);
    ok(['commit', '-m', 'failure fixture']);
    ok(['remote', 'add', 'origin', remote]);
    const failed = git(['push', 'origin', 'HEAD:refs/heads/main']);
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /事前チェックに失敗/);
    assert.notEqual(git(['--git-dir', remote, 'rev-parse', '--verify', 'refs/heads/main'], temp).status, 0);
    writeFileSync(check, 'process.exitCode = 0;\n');
    ok(['add', '.']);
    ok(['commit', '-m', 'passing fixture']);
    ok(['push', 'origin', 'HEAD:refs/heads/main']);
    assert.equal(ok(['--git-dir', remote, 'rev-parse', 'refs/heads/main'], temp), ok(['rev-parse', 'HEAD']));
    writeFileSync(check, 'process.exitCode = 1;\n');
    const dirty = git(['push', 'origin', 'HEAD:refs/heads/other']);
    assert.notEqual(dirty.status, 0);
    assert.match(dirty.stderr, /未コミット/);
  } finally {
    if (path.dirname(temp) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('tidyin-hook-test-')) {
      rmSync(temp, { recursive: true, force: true });
    }
  }
});
