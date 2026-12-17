import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

test('unsigned iOS device packaging handles valid and invalid builds', () => {
  const script = fileURLToPath(new URL('../../.github/scripts/test-package-ios-device-ipa.sh', import.meta.url));
  let bash = 'bash';
  if (process.platform === 'win32') {
    // Git for Windows supplies Bash alongside the Git executable used by this project.
    const gitExecPath = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim();
    bash = path.resolve(gitExecPath, '../../../bin/bash.exe');
  }
  const result = spawnSync(bash, [script.replaceAll('\\', '/')], { encoding: 'utf8', timeout: 120_000 });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
