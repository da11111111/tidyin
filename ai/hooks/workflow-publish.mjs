import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fingerprint, gitEnvironment, isDesign } from './workflow-state.mjs';

function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, env: gitEnvironment(), encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) throw new Error('git ' + args[0] + ' に失敗しました: ' + (result.stderr || result.error?.message));
  return result.stdout;
}
const entries = (value) => value.split('\0').filter(Boolean);
const metadata = (file) => file.replaceAll('\\', '/').toLowerCase().startsWith('.codex/workflow/');

export function publishApproved(source, config, authorization) {
  if (!authorization || authorization.snapshot !== fingerprint(source)
    || authorization.head !== git(source, ['rev-parse', 'HEAD']).trim()
    || authorization.configHash !== createHash('sha256').update(JSON.stringify(config)).digest('hex')) throw new Error('最終承認が現在の差分と一致しません。');
  const names = [config?.docsBranch, config?.implementationBranch];
  const patterns = [/^(phase\d+_[a-z0-9_]+)_docs$/, /^(phase\d+_[a-z0-9_]+)_implementation$/];
  const matches = names.map((name, index) => typeof name === 'string' ? name.match(patterns[index]) : null);
  if (!matches[0] || !matches[1] || matches[0][1] !== matches[1][1] || typeof config.message !== 'string' || !config.message.trim())
    throw new Error('同じ目的の docs・implementation ブランチとコミットメッセージが必要です。');
  const worktrees = git(source, ['worktree', 'list', '--porcelain', '-z']).split('\0\0').filter(Boolean);
  const targets = names.map((name) => {
    const block = worktrees.map((item) => item.split('\0')).find((lines) => lines.includes('branch refs/heads/' + name));
    const target = block?.find((line) => line.startsWith('worktree '))?.slice(9);
    if (!target || path.resolve(target).toLowerCase() === path.resolve(source).toLowerCase()) throw new Error('別のクリーンな作業ツリーが必要です: ' + name);
    if (git(target, ['rev-parse', 'HEAD']).trim() !== authorization.head || git(target, ['status', '--porcelain=v1', '--untracked-files=all']).trim())
      throw new Error('対象ブランチの基準SHAまたは作業状態が一致しません: ' + name);
    if (git(target, ['config', '--get', 'core.hooksPath']).trim().replaceAll('\\', '/') !== '.githooks')
      throw new Error('既存のGit Hookを設定してください: ' + name);
    if (!existsSync(path.join(target, '.githooks/pre-push')) || !existsSync(path.join(target, 'product/node_modules')))
      throw new Error('Git Hook と依存関係を対象作業ツリーに用意してください: ' + name);
    return target;
  });
  const files = [...new Set([
    ...entries(git(source, ['diff', '--name-only', '--no-renames', '-z', 'HEAD'])),
    ...entries(git(source, ['ls-files', '--others', '--exclude-standard', '-z'])),
  ])].filter((file) => !metadata(file));
  if (!files.length) throw new Error('公開する差分がありません。');
  for (const file of files) {
    const absolute = path.join(source, file);
    const stat = lstatSync(absolute, { throwIfNoEntry: false });
    if (stat && !stat.isFile()) throw new Error('通常ファイル以外は手動確認が必要です: ' + file);
  }
  for (const [index, target] of targets.entries()) {
    const tracked = new Set(entries(git(target, ['ls-files', '--cached', '-z'])));
    for (const file of files.filter((item) => isDesign(item) === (index === 0))) {
      const destination = path.join(target, file);
      if (lstatSync(destination, { throwIfNoEntry: false }) && !tracked.has(file))
        throw new Error('公開先に未追跡ファイルがあります: ' + file);
      let current = destination;
      while (path.resolve(current) !== path.resolve(target)) {
        const stat = lstatSync(current, { throwIfNoEntry: false });
        if (stat?.isSymbolicLink()) throw new Error('リンクを含む公開先は手動確認が必要です: ' + file);
        const parent = path.dirname(current);
        if (parent === current) throw new Error('公開先が不正です。');
        current = parent;
      }
    }
  }
  const historyFile = path.join(source, '.codex/workflow/publish-history.json');
  const history = { time: new Date().toISOString(), snapshot: authorization.snapshot, branches: [] };
  const save = () => writeFileSync(historyFile, JSON.stringify(history, null, 2));
  save();
  try {
    for (let index = 0; index < targets.length; index++) {
      const selected = files.filter((file) => isDesign(file) === (index === 0));
      if (!selected.length) continue;
      const target = targets[index];
      const entry = { branch: names[index], files: selected, status: 'preparing' };
      history.branches.push(entry); save();
      for (const file of selected) {
        const from = path.join(source, file), to = path.join(target, file);
        if (existsSync(from)) {
          mkdirSync(path.dirname(to), { recursive: true });
          copyFileSync(from, to); chmodSync(to, lstatSync(from).mode);
        } else if (existsSync(to)) rmSync(to);
      }
      git(target, ['add', '--', ...selected]);
      git(target, ['commit', '-m', config.message]);
      entry.commit = git(target, ['rev-parse', 'HEAD']).trim(); entry.status = 'committed'; save();
    }
    for (const entry of history.branches) {
      const target = targets[names.indexOf(entry.branch)];
      git(target, ['push', 'origin', entry.branch]);
      entry.status = 'pushed'; save();
    }
  } catch (error) {
    history.error = error.message; save(); throw error;
  }
  return history;
}
