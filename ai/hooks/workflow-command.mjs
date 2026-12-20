import { publishApproved } from './workflow-publish.mjs';
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fingerprint } from './workflow-state.mjs';

const action = process.argv[2];
if (!['propose', 'review-proposal', 'seal', 'verify', 'submit', 'review-implementation', 'finalize', 'publish'].includes(action)) {
  console.error('不明な操作です。'); process.exitCode = 1;
} else if (action === 'publish') {
  const folder = path.join(process.cwd(), '.codex/workflow');
  const authorizationFile = path.join(folder, 'publish-authorization.json');
  const authorization = JSON.parse(readFileSync(authorizationFile, 'utf8'));
  const config = JSON.parse(readFileSync(path.join(folder, 'publish.json'), 'utf8'));
  rmSync(authorizationFile);
  try { console.log(JSON.stringify(publishApproved(process.cwd(), config, authorization), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
} else if (action === 'verify') {
  const cwd = process.cwd();
  const before = fingerprint(cwd);
  const commands = ['npm run check:build'];
  const result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'check:build'],
    { cwd: path.join(cwd, 'product'), encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 32 * 1024 * 1024 });
  const exitCode = result.status === 0 && fingerprint(cwd) === before ? 0 : 1;
  mkdirSync(path.join(cwd, '.codex/workflow'), { recursive: true });
  const report = {
    snapshot: before, commands, exitCode, time: new Date().toISOString(),
    output: ((result.stdout ?? '') + (result.stderr ?? '') + (result.error?.message ?? '')).slice(-12000),
  };
  writeFileSync(path.join(cwd, '.codex/workflow/verification.json'), JSON.stringify(report, null, 2));
  appendFileSync(path.join(cwd, '.codex/workflow/verification-history.jsonl'), JSON.stringify(report) + '\n');
  process.stdout.write(result.stdout ?? ''); process.stderr.write(result.stderr ?? '');
  process.exitCode = exitCode;
} else {
  console.log('承認記録を確認しました: ' + action);
}
