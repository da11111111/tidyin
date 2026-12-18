import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isTidyinRemote } from './bootstrap.mjs';
import { inspectToolCall } from '../.codex/hooks/pre-tool-use.mjs';

const snapshot = fileURLToPath(new URL('../', import.meta.url));
const skillDir = path.join(snapshot, '.agents', 'skills');
function checkRepo(cwd) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return false;
  const git = spawnSync('git', ['-C', cwd, 'remote', 'get-url', 'origin'], { encoding: 'utf8', timeout: 3000, windowsHide: true });
  return git.status === 0 && isTidyinRemote(git.stdout);
}
function select(prompt) {
  const names = [];
  if (/\bci\b|github\s*actions|ビルド|シミュレータ|キャッシュ|ipa|実行ログ/i.test(prompt)) names.push('tidyin-ci-operations');
  if (/\bpr\b|pull\s*request|プルリク/i.test(prompt)) names.push('tidyin-pr-creation');
  if (/ブランチ|マージ|コミット|プッシュ|\b(?:branch|merge|push)\b/i.test(prompt)) names.push('tidyin-branch-strategy');
  if (/進捗|見積|工数|あと何分/i.test(prompt)) names.push('tidyin-progress-reporting');
  if (/仕様|要望|設計|レイアウト|実装|機能追加|不具合|修正/i.test(prompt)) {
    names.push(fs.existsSync(path.join(skillDir, 'tidyin-spec-management', 'SKILL.md')) ? 'tidyin-spec-management' : 'tidyin-development');
  }
  return names;
}
export function route(event) {
  if (!checkRepo(event?.cwd)) return null;
  const type = event.hook_event_name;
  if (type === 'PreToolUse') {
    const reason = inspectToolCall(event);
    return reason ? { hookSpecificOutput: { hookEventName: type, permissionDecision: 'deny', permissionDecisionReason: reason } } : null;
  }
  if (!['SessionStart', 'UserPromptSubmit'].includes(type)) return null;
  const names = fs.readdirSync(skillDir).filter(n => fs.existsSync(path.join(skillDir, n, 'SKILL.md')));
  const lines = ['tidyin承認済みハーネス: ' + path.basename(path.resolve(snapshot)), '製品仕様は実際の作業ツリーの spec/ を参照してください。管理Skillは次の固定スナップショットを優先します: ' + skillDir];
  if (type === 'SessionStart') lines.push('利用可能Skill: ' + names.join(', '));
  else for (const n of select(String(event.prompt ?? ''))) if (names.includes(n)) {
    const file = path.join(skillDir, n, 'SKILL.md');
    lines.push('適用Skill: ' + file + '\n' + fs.readFileSync(file, 'utf8'));
  }
  return { hookSpecificOutput: { hookEventName: type, additionalContext: lines.join('\n\n') } };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    let input = '';
    for await (const chunk of process.stdin) input += chunk;
    const output = route(JSON.parse(input));
    if (output) console.log(JSON.stringify(output));
  } catch (error) { console.error('[tidyin-harness] ' + error.message); process.exitCode = 1; }
}
