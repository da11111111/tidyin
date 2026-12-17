import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
try {
  const refs = readFileSync(0, 'utf8').trim().split('\n').filter(Boolean).map((line) => line.trim().split(/\s+/));
  const head = git('rev-parse', 'HEAD');
  if (git('status', '--porcelain', '--untracked-files=normal')) throw new Error('未コミットの変更があります。確認対象と送信内容を一致させてください');
  let full = false;
  for (const [localRef, localSha, , remoteSha] of refs) {
    if (!localSha || /^0+$/.test(localSha)) continue;
    if (git('rev-parse', localSha + '^{}') !== head) throw new Error(localRef + ' は現在の HEAD と一致しません');
    let base = remoteSha;
    if (!base || /^0+$/.test(base)) {
      try { base = git('merge-base', head, 'origin/develop'); } catch { full = true; continue; }
    }
    let changed;
    try { changed = git('diff', '--name-only', base, head).split('\n').filter(Boolean); }
    catch { full = true; continue; }
    if (!changed.length) full = true;
    // Documentation-only changes still run all static checks and tests.
    if (changed.some((file) => !file.endsWith('.md') && !file.startsWith('spec/'))) full = true;
  }
  if (!refs.some((ref) => ref[1] && !/^0+$/.test(ref[1]))) process.exit(0);
  const result = spawnSync(process.execPath, [path.join(root, 'product/scripts/build-preflight.mjs'), ...(full ? [] : ['--quick'])],
    { cwd: root, stdio: 'inherit' });
  if (result.error || result.status !== 0) throw new Error('事前チェックに失敗したためプッシュを中止しました');
} catch (error) {
  console.error('[pre-push] ' + error.message);
  process.exitCode = 1;
}
