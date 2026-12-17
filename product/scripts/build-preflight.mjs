import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const expo = path.join(root, 'node_modules/expo/bin/cli');
const env = { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1', EXPO_NO_DOTENV: '1' };
const quick = process.argv.includes('--quick');
const start = performance.now();
function run(label, command, args, quiet = false) {
  const before = performance.now();
  console.log('[build-check] ' + label);
  const result = spawnSync(command, args, { cwd: root, env, stdio: quiet ? ['ignore', 'ignore', 'inherit'] : 'inherit' });
  console.log('[build-check] ' + label + ' ' + ((performance.now() - before) / 1000).toFixed(1) + '秒');
  if (result.error || result.status !== 0) throw new Error(label + ' に失敗しました');
}
try {
  if (process.platform === 'win32') {
    const dirs = [path.dirname(process.execPath), ...(process.env.PATH ?? '').split(path.delimiter)];
    const npmCli = [process.env.npm_execpath, ...dirs.map((dir) => path.join(dir, 'node_modules/npm/bin/npm-cli.js'))]
      .find((candidate) => candidate && existsSync(candidate));
    if (!npmCli) throw new Error('npm の実行ファイルを特定できません');
    run('型・Lint・単体試験・依存照合', process.execPath, [npmCli, 'run', 'check']);
  } else {
    run('型・Lint・単体試験・依存照合', 'npm', ['run', 'check']);
  }
  run('Expo 依存版', process.execPath, [expo, 'install', '--check']);
  if (!quick) {
    run('Expo 設定とプラグイン', process.execPath, [expo, 'config', '--type', 'introspect', '--json'], true);
    const folder = mkdtempSync(path.join(os.tmpdir(), 'tidyin-ios-export-'));
    try {
      run('iOS JavaScript バンドル', process.execPath, [expo, 'export', '--platform', 'ios', '--output-dir', folder]);
    } finally {
      // Only remove the directory created by mkdtemp above.
      if (path.dirname(folder) === path.resolve(os.tmpdir()) && path.basename(folder).startsWith('tidyin-ios-export-')) {
        rmSync(folder, { recursive: true, force: true });
      }
    }
  }
  console.log('[build-check] 合格 合計 ' + ((performance.now() - start) / 1000).toFixed(1) + '秒');
} catch (error) {
  console.error('[build-check] ' + error.message);
  process.exitCode = 1;
}
