import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const prefix = 'tidyin-harness: ';
const events = ['SessionStart', 'UserPromptSubmit', 'PreToolUse'];
const skillName = /^tidyin-[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const isTidyinRemote = (url) => /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)da11111111\/tidyin(?:\.git)?\/?$/i.test(url.trim());

function git(repo, args, binary = false) {
  const result = spawnSync('git', ['-C', repo, ...args], { encoding: binary ? null : 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 15000, windowsHide: true });
  if (result.status !== 0) throw new Error('Git検査失敗: ' + args[0] + ' ' + String(result.stderr ?? result.error ?? ''));
  return binary ? result.stdout : result.stdout.trim();
}
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
function present(p) { try { fs.lstatSync(p); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } }
function atomicJson(p, value) {
  const tmp = p + '.tidyin-' + process.pid + '-' + Date.now();
  try { fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' }); fs.renameSync(tmp, p); }
  finally { if (present(tmp)) fs.unlinkSync(tmp); }
}
function hookGroups(config, router) {
  const normalized = router.replaceAll('\\', '/');
  if (/["`$\r\n]/.test(normalized)) throw new Error('Hookパスに未対応の特殊文字があります');
  const command = "node '" + normalized.replaceAll("'", "'\\''") + "'";
  const commandWindows = 'node "' + normalized + '"';
  const next = structuredClone(config);
  next.hooks ??= {};
  for (const event of events) {
    const groups = next.hooks[event] ?? [];
    if (!Array.isArray(groups)) throw new Error('既存Hook形式が不正です: ' + event);
    const keep = groups.filter(group => {
      const owned = group.hooks?.filter(h => String(h.statusMessage ?? '').startsWith(prefix)) ?? [];
      if (owned.length && owned.length !== group.hooks.length) throw new Error('混在Hookを変更できません');
      return !owned.length;
    });
    keep.push({ ...(event === 'PreToolUse' ? { matcher: 'Bash|exec_command' } : {}),
      hooks: [{ type: 'command', command, commandWindows, timeout: 10, statusMessage: prefix + event }] });
    next.hooks[event] = keep;
  }
  return next;
}
function settings(home, codexHome) {
  const root = path.resolve(codexHome, 'tidyin-harness');
  return { root, releases: path.join(root, 'releases'), state: path.join(root, 'active.json'),
    skills: path.join(home, '.agents', 'skills'), hooks: path.join(codexHome, 'hooks.json') };
}
function managedLink(dest, expected) {
  return present(dest) && fs.lstatSync(dest).isSymbolicLink() && fs.realpathSync(dest) === fs.realpathSync(expected);
}
function gitFiles(repo, commit) {
  const listing = git(repo, ['ls-tree', '-r', '-z', commit, '--', '.agents/skills', '.codex/hooks/pre-tool-use.mjs', 'harness/router.mjs', 'harness/bootstrap.mjs'], true).toString('utf8');
  return listing.split('\0').filter(Boolean).map(row => {
    const match = /^(100644|100755) blob [0-9a-f]+\t(.+)$/.exec(row);
    if (!match) throw new Error('通常ファイル以外は導入できません');
    const name = match[2];
    if (name.split('/').some(piece => !piece || piece === '.' || piece === '..' || /[\\:<>|"*?\x00-\x1f]/.test(piece))) throw new Error('不正なパス');
    return name;
  });
}
export function install({ repo, commit, home = os.homedir(), codexHome = process.env.CODEX_HOME || path.join(home, '.codex') }) {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('承認済みのフルコミットSHAを指定してください');
  if (!isTidyinRemote(git(repo, ['remote', 'get-url', 'origin']))) throw new Error('tidyinの管理用cloneで実行してください');
  git(repo, ['merge-base', '--is-ancestor', commit, 'refs/remotes/origin/develop']);
  const s = settings(home, codexHome);
  const files = gitFiles(repo, commit);
  const names = files.filter(f => /^\.agents\/skills\/[^/]+\/SKILL\.md$/.test(f)).map(f => f.split('/')[2]);
  if (!names.length || names.some(n => !skillName.test(n)) || !files.includes('harness/router.mjs') || !files.includes('harness/bootstrap.mjs') || !files.includes('.codex/hooks/pre-tool-use.mjs')) throw new Error('導入対象Skill/Hookが不足または不正です');
  if (files.some(f => f.startsWith('.agents/skills/') && !names.includes(f.split('/')[2]))) throw new Error('定義のないSkillファイルがあります');
  const version = path.join(s.releases, commit);
  const old = present(s.state) ? readJson(s.state) : null;
  if (old && (!/^[a-f0-9]{40}$/.test(old.commit) || !Array.isArray(old.names) || old.names.some(n => !skillName.test(n)))) throw new Error('導入状態が不正です');
  if (old?.names.some(n => !names.includes(n))) throw new Error('削除されたSkillは自動削除しません。先に旧導入状態を確認してください');
  for (const name of names) {
    const dest = path.join(s.skills, name);
    const previous = old && path.join(s.releases, old.commit, '.agents', 'skills', name);
    if (present(dest) && (!old?.names.includes(name) || !managedLink(dest, previous))) throw new Error('未管理のSkillを上書きしません: ' + dest);
  }
  const hadHooks = present(s.hooks);
  const config = hadHooks ? readJson(s.hooks) : { hooks: {} };
  const next = hookGroups(config, path.join(version, 'harness', 'router.mjs'));
  fs.mkdirSync(s.releases, { recursive: true });
  fs.mkdirSync(s.skills, { recursive: true });
  const lock = path.join(s.root, 'install.lock');
  fs.mkdirSync(lock);
  const changed = [];
  let hookWritten = false;
  try {
    if (present(version)) {
      for (const f of files) if (!fs.readFileSync(path.join(version, f)).equals(git(repo, ['show', commit + ':' + f], true))) throw new Error('保存済みスナップショットが変更されています: ' + f);
    } else {
      const staging = fs.mkdtempSync(path.join(s.releases, '.stage-'));
      try {
        for (const f of files) {
          const dest = path.join(staging, f);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, git(repo, ['show', commit + ':' + f], true), { flag: 'wx' });
        }
        fs.renameSync(staging, version);
      } finally { if (present(staging)) fs.rmSync(staging, { recursive: true, force: true }); }
    }
    for (const name of names) {
      const dest = path.join(s.skills, name);
      const previous = present(dest) ? path.join(s.releases, old.commit, '.agents', 'skills', name) : null;
      if (previous) fs.unlinkSync(dest);
      changed.push({ dest, previous });
      fs.symlinkSync(path.join(version, '.agents', 'skills', name), dest, process.platform === 'win32' ? 'junction' : 'dir');
    }
    if (present(s.hooks)) fs.copyFileSync(s.hooks, path.join(s.root, 'hooks-backup-' + Date.now() + '.json'));
    atomicJson(s.hooks, next); hookWritten = true;
    atomicJson(s.state, { commit, names });
  } catch (error) {
    for (const { dest, previous } of changed.reverse()) {
      if (present(dest)) fs.unlinkSync(dest);
      if (previous) fs.symlinkSync(previous, dest, process.platform === 'win32' ? 'junction' : 'dir');
    }
    if (hookWritten) {
      if (hadHooks) atomicJson(s.hooks, config);
      else fs.unlinkSync(s.hooks);
    }
    throw error;
  } finally { fs.rmdirSync(lock); }
  return doctor({ home, codexHome });
}
export function doctor({ home = os.homedir(), codexHome = process.env.CODEX_HOME || path.join(home, '.codex') } = {}) {
  const s = settings(home, codexHome);
  const active = readJson(s.state);
  if (!/^[a-f0-9]{40}$/.test(active.commit) || !Array.isArray(active.names) || !active.names.length || active.names.some(n => !skillName.test(n))) throw new Error('導入状態が不正です');
  const version = path.join(s.releases, active.commit);
  for (const name of active.names) {
    if (!managedLink(path.join(s.skills, name), path.join(version, '.agents', 'skills', name)) || !present(path.join(s.skills, name, 'SKILL.md'))) throw new Error('Skillリンクが不正です: ' + name);
  }
  if (!present(path.join(version, '.codex', 'hooks', 'pre-tool-use.mjs')) || !present(path.join(version, 'harness', 'router.mjs'))) throw new Error('Hook本体がありません');
  const config = readJson(s.hooks);
  const expected = hookGroups(config, path.join(version, 'harness', 'router.mjs'));
  for (const event of events) {
    if (JSON.stringify(config.hooks[event]) !== JSON.stringify(expected.hooks[event])) throw new Error('Hook設定が一致しません: ' + event);
  }
  return { commit: active.commit, skills: active.names, hookConfig: s.hooks, note: 'Codexを再起動し /hooks の信頼状態と /skills を確認してください' };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [action, flag, commit, ...rest] = process.argv.slice(2);
    if (action === 'doctor' && !flag) console.log(JSON.stringify(doctor(), null, 2));
    else if (action === 'install' && flag === '--commit' && commit && !rest.length) console.log(JSON.stringify(install({ repo: process.cwd(), commit }), null, 2));
    else throw new Error('使用方法: node harness/bootstrap.mjs install --commit <SHA> | doctor');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
