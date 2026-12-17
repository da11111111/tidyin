import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
if (process.env.CI) {
  console.log('[hooks] CI ではローカルフックの設定を省略します');
} else {
  try {
    const top = git('rev-parse', '--show-toplevel');
    if (path.resolve(top).toLowerCase() !== path.resolve(root).toLowerCase()) throw new Error('Git ルートが一致しません');
    let configured = '';
    try { configured = git('config', '--get', 'core.hooksPath'); } catch { /* unset */ }
    if (configured && configured !== '.githooks') throw new Error('既存の core.hooksPath を保全します。既存フックに事前チェックを統合してください');
    if (!configured) {
      const existing = git('rev-parse', '--git-path', 'hooks/pre-push');
      if (existsSync(path.resolve(root, existing))) throw new Error('既存の pre-push を保全します。事前チェックを統合してください');
      git('config', '--local', 'core.hooksPath', '.githooks');
    }
    console.log('[hooks] pre-push を設定しました');
  } catch (error) {
    console.error('[hooks] ' + error.message);
    process.exitCode = 1;
  }
}
