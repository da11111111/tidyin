import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, realpathSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

const roles = ['specification', 'implementation'];
const directory = '.codex/workflow';
const hash = (value) => createHash('sha256').update(value).digest('hex');
const valid = (value) => typeof value === 'string' && value.trim().length > 0 && value.length <= 1024;
const read = (file) => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) : null;
export function gitEnvironment() {
  const env = { ...process.env };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES']) delete env[key];
  return env;
}
const git = (cwd, args) => {
  const result = spawnSync('git', args, { cwd, env: gitEnvironment(), encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) throw new Error('Git検査に失敗しました: ' + (result.stderr || result.error?.message || args[0]));
  return result.stdout;
};
const normalize = (file) => file.replaceAll('\\', '/').replace(/^\.\//, '');
export const isDesign = (file) => {
  const p = normalize(file).toLowerCase();
  return p === 'AGENTS.md' || p.startsWith('spec/')
    || /^ai\/skills\/.*\/SKILL\.md$/i.test(p) || p === 'ai/readme.md' || p === 'readme.md';
};
const isRecord = (file) => normalize(file).toLowerCase().startsWith(directory + '/');
export function fingerprint(cwd, designOnly = false) {
  const files = [...new Set(git(cwd, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0').filter(Boolean))].sort();
  const digest = createHash('sha256');
  for (const file of files) {
    if (isRecord(file) || (designOnly && !isDesign(file))) continue;
    const absolute = path.join(cwd, file);
    if (!existsSync(absolute) || !statSync(absolute).isFile()) continue;
    digest.update(file + '\0').update(readFileSync(absolute)).update('\0');
  }
  return digest.digest('hex');
}
export function isReadOnlyShell(command) {
  if (typeof command !== 'string' || /[\r\n;|&<>\x60$(){}]|(?:^|\s)--(?:output|ext-diff|textconv|exec|config|pre|pre-glob|paginate|show-signature)(?:=|\s|$)/i.test(command)) return false;
  return /^(?:git(?:\.exe)?\s+(?:status|diff|log|show|ls-files|rev-parse)(?:\s|$)|git(?:\.exe)?\s+remote\s+get-url\s+origin\s*$|git(?:\.exe)?\s+branch\s+--show-current\s*$|(?:Get-Content|Get-ChildItem|Select-String|Get-Location|rg|cat|pwd|ls)(?:\s|$))/i.test(command.trim());
}
function audit(state, action, role, details = {}) {
  state.audit.push({ time: new Date().toISOString(), turnId: state.turnId, action, role, agentId: state.roles[role]?.id ?? null, proposal: state.proposal ?? null, design: state.design ?? null, implementation: state.implementation?.snapshot ?? null, ...details });
}
function invalidate(state, level, reason) {
  const fields = level === 'proposal' ? ['proposal', 'proposalReview', 'design', 'implementation', 'implementationReview', 'final']
    : level === 'design' ? ['design', 'implementation', 'implementationReview', 'final']
    : ['implementation', 'implementationReview', 'final'];
  if (fields.some((field) => state[field])) {
    audit(state, 'invalidated', 'hook', { level, reason });
    for (const field of fields) delete state[field];
    delete state.finalHead;
  }
}
function refresh(state, cwd) {
  if (state.proposal) {
    const file = path.join(cwd, directory, 'proposal.json');
    if (!existsSync(file) || hash(readFileSync(file)) !== state.proposal) invalidate(state, 'proposal', '修正案が変更されました');
  }
  if (state.design && fingerprint(cwd, true) !== state.design) invalidate(state, 'design', '設計書が変更されました');
  if (state.implementation && fingerprint(cwd) !== state.implementation.snapshot) invalidate(state, 'implementation', '実装差分が変更されました');
}
const textList = (items) => Array.isArray(items) && items.length > 0 && items.every(valid);
const qualityCriteria = ['designPrinciples', 'specConsistency', 'regressionPrevention', 'codeQuality', 'safety', 'performance', 'testQuality'];
function roleFor(event, state) {
  if (valid(event.agent_id)) return roles.find((role) => state.roles[role]?.id === event.agent_id) ?? 'unknown';
  const role = roles.find((name) => state.roles[name]?.turn === event.turn_id && event.turn_id !== state.turnId);
  if (!role && roles.some((name) => state.roles[name]?.turn === state.turnId)) return 'unknown';
  return role ?? (event.turn_id === state.turnId ? 'main' : 'unknown');
}
function commandAction(command) {
  if (typeof command !== 'string') return null;
  const match = command.trim().match(/^node\s+ai\/hooks\/workflow-command\.mjs\s+(propose|review-proposal|seal|verify|submit|review-implementation|finalize|publish)\s*$/);
  return match?.[1] ?? null;
}
function recordAction(action, role, state, cwd) {
  const allowed = { propose: 'specification', 'review-proposal': 'implementation', seal: 'specification',
    verify: 'implementation', submit: 'implementation', 'review-implementation': 'specification', finalize: 'main', publish: 'main' };
  if (allowed[action] !== role) return '担当がこの操作を実行する権限がありません。';
  const file = path.join(cwd, directory);
  if (action === 'verify') return state.design ? null : '設計確定前は検証提出を開始できません。';
  if (action === 'publish') {
    if (!state.final || state.final !== fingerprint(cwd)) return '最終承認が必要です。';
    const config = read(path.join(file, 'publish.json'));
    if (!config) return '公開先とコミットメッセージを記録してください。';
    writeFileSync(path.join(file, 'publish-authorization.json'), JSON.stringify({ snapshot: state.final, head: git(cwd, ['rev-parse', 'HEAD']).trim(), configHash: hash(JSON.stringify(config)) }));
    audit(state, 'publish-requested', role); return null;
  }
  let data;
  try { data = read(path.join(file, action === 'propose' ? 'proposal.json' : action + '.json')); }
  catch { return '承認記録の JSON が不正です。'; }
  if (action === 'propose') {
    if (state.proposalChanges && hash(readFileSync(path.join(file, 'proposal.json'))) === state.proposalChanges) return '差し戻された修正案を修正してください。';
    if (!valid(data?.proposal) || !textList(data.sources) || !textList(data.impact) || !textList(data.checks)) return '修正案、根拠、影響範囲、検証項目を記録してください。';
    invalidate(state, 'proposal', '修正案を提出しました');
    state.proposal = hash(readFileSync(path.join(file, 'proposal.json'))); delete state.proposalChanges;
  } else if (action === 'review-proposal' || action === 'review-implementation') {
    if (!['approve', 'changes'].includes(data?.verdict) || !textList(data.evidence)
      || !Array.isArray(data.unverified) || !data.unverified.every(valid)) return '判定、根拠、未検証事項を記録してください。';
    const criteria = action === 'review-proposal' ? ['technical', 'impact', 'consistency'] : ['diff', 'design', 'tests'];
    if (!criteria.every((key) => ['pass', 'fail', 'unverified'].includes(data.checks?.[key]?.result)
      && valid(data.checks[key].evidence))) return '各観点の判定と根拠を記録してください。';
    if (!qualityCriteria.every((key) => ['pass', 'fail', 'unverified'].includes(data.qualityChecks?.[key]?.result)
      && valid(data.qualityChecks[key].evidence))) return '品質7項目の判定と根拠を記録してください。';
    if (data.verdict === 'approve' && !criteria.every((key) => data.checks[key].result === 'pass'))
      return '未検証または不合格の観点を承認できません。';
    if (data.verdict === 'approve' && (data.unverified.length > 0 || !qualityCriteria.every((key) => data.qualityChecks[key].result === 'pass')))
      return '未検証事項または未検証・不合格の品質項目を承認できません。';
    if (action === 'review-proposal' && (!state.proposal || state.proposalChanges)) return '修正案が未提出です。';
    if (action === 'review-implementation' && (!state.implementation || state.implementationChanges)) return '実装と検証が未提出です。';
    if (data.verdict === 'changes') {
      if (action === 'review-proposal') { state.proposalChanges = state.proposal; delete state.proposalReview; invalidate(state, 'design', '修正案を差し戻しました'); }
      else { state.implementationChanges = state.implementation.snapshot; invalidate(state, 'implementation', '実装を差し戻しました'); }
    } else if (action === 'review-proposal') state.proposalReview = state.proposal;
    else state.implementationReview = state.implementation.snapshot;
  } else if (action === 'seal') {
    if (!state.proposalReview || state.proposalReview !== state.proposal || !valid(data?.evidence)) return '承認済み修正案と設計確認の根拠が必要です。';
    invalidate(state, 'design', '設計を確定しました');
    state.design = fingerprint(cwd, true);
  } else if (action === 'submit') {
    const verification = read(path.join(file, 'verification.json'));
    if (state.implementationChanges === fingerprint(cwd)) return '差し戻された実装を修正して再検証してください。';
    if (!state.design || !valid(data?.selfReview) || !verification || verification.exitCode !== 0
      || verification.snapshot !== fingerprint(cwd) || !textList(verification.commands)) return '設計確定、現差分の成功した検証記録、セルフレビューが必要です。';
    state.implementation = { snapshot: verification.snapshot, verification }; delete state.implementationChanges;
    delete state.implementationReview; delete state.final;
  } else if (action === 'finalize') {
    if (!state.implementationReview || state.implementationReview !== state.implementation?.snapshot || !valid(data?.evidence)) return '実装承認と最終確認の根拠が必要です。';
    state.final = state.implementationReview; state.finalHead = git(cwd, ['rev-parse', 'HEAD']).trim();
  }
  audit(state, action, role, { result: data?.verdict ?? 'recorded', evidence: data?.evidence ?? data?.selfReview ?? null, ...(action === 'propose' ? { proposalDetails: data } : {}), ...(data?.checks ? { checks: data.checks, qualityChecks: data.qualityChecks, unverified: data.unverified } : {}), ...(action === 'submit' ? { verification: { exitCode: state.implementation.verification.exitCode, commands: state.implementation.verification.commands, snapshot: state.implementation.snapshot } } : {}) });
  return null;
}
function physicalPath(file) {
  let current = file;
  const tail = [];
  while (!lstatSync(current, { throwIfNoEntry: false })) {
    const parent = path.dirname(current);
    if (parent === current) throw new Error('パスを解決できません。');
    tail.unshift(path.basename(current)); current = parent;
  }
  return path.join(realpathSync.native(current), ...tail);
}
function writePaths(event) {
  const input = event.tool_input ?? {};
  if (typeof input.file_path === 'string') return [input.file_path];
  const patch = input.command ?? input.patch ?? input.input;
  if (typeof patch !== 'string') return [];
  return [...patch.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)].map((match) => match[1]);
}
export function workflowDenial(event, state, cwd = event.cwd) {
  const tool = String(event.tool_name ?? '');
  const command = event.tool_input?.command ?? event.tool_input?.cmd;
  if (/^(?:Bash|exec_command)$/i.test(tool) && isReadOnlyShell(command)) return null;
  if (/^mcp__/i.test(tool) && /__(?:get|list|read|search|fetch|inspect)(?:_|$)/i.test(tool)) return null;
  if (!state) return '指示単位の承認記録がありません。';
  refresh(state, cwd);
  const role = roleFor(event, state);
  if (/^(?:Bash|exec_command)$/i.test(tool)) {
    const action = commandAction(command);
    if (action) return recordAction(action, role, state, cwd);
    if (typeof command === 'string' && /^git(?:\.exe)?\s+(?:add|commit|push)(?:\s|$)/i.test(command.trim())
      && !/[\r\n;|&<>\x60$(){}]/.test(command) && role === 'main' && state.final && state.final === fingerprint(cwd)) {
      const text = command.trim();
      const branch = git(cwd, ['branch', '--show-current']).trim();
      if (!/^(?:phase\d+_[a-z0-9_]+_(?:docs|implementation)|release_[a-z0-9_.-]+)$/i.test(branch)) return '保護ブランチへの操作は禁止です。';
      const operation = text.match(/^git(?:\.exe)?\s+(add|commit|push)\b/i)?.[1].toLowerCase();
      if (operation === 'add' && !/^git(?:\.exe)?\s+add\s+(?:\.|--\s+[^-][^\r\n]*)$/i.test(text)) return '承認済みのパスを指定してください。';
      if (operation === 'commit' && !/^git(?:\.exe)?\s+commit\s+-m\s+(?:"[^"]+"|'[^']+')$/i.test(text)) return '通常のコミットのみ許可します。';
      if (operation === 'push' && text !== 'git push origin HEAD' && text !== 'git push origin ' + branch) return '現在の作業ブランチへの通常pushのみ許可します。';
      const head = git(cwd, ['rev-parse', 'HEAD']).trim();
      if (operation === 'commit' || operation === 'push') {
        const paths = operation === 'commit' ? git(cwd, ['diff', '--cached', '--name-only', '--no-renames', '-z'])
          : git(cwd, ['diff-tree', '--no-commit-id', '--name-only', '--no-renames', '-r', '-z', 'HEAD']);
        const docs = branch.endsWith('_docs');
        if (!branch.startsWith('release_') && paths.split('\0').filter(Boolean).some((file) => isDesign(file) !== docs))
          return '仕様と実装は別ブランチに分けてください。統合作業ツリーでは publish を使用します。';
      }
      if (operation === 'commit' && head !== state.finalHead) return '最終確認後にHEADが変更されています。';
      if (operation === 'push' && (head === state.finalHead || git(cwd, ['rev-parse', 'HEAD^']).trim() !== state.finalHead)) return '承認対象から作成したコミットを確認してください。';
      const status = git(cwd, ['status', '--porcelain=v1', '--untracked-files=all']);
      if (operation === 'commit' && status.split('\n').some((line) => line && (line.startsWith('??') || line[1] !== ' '))) return '未ステージの変更があります。承認済み差分をステージしてください。';
      if (operation === 'push' && status.trim()) return 'push 前に承認済み差分をコミットしてください。';
      if (/--no-verify|--force|(?:^|\s)-f(?:\s|$)/i.test(text)) return '品質検査の迂回は禁止です。';
      return null;
    }
    return '段階承認中のシェル変更は禁止です。担当と承認状態を確認してください。';
  }
  if (!/^(?:apply_patch|Edit|Write)$/i.test(tool)) return 'このツールでの変更は許可されていません。';
  let paths;
  try {
    const realRoot = realpathSync.native(cwd);
    const eventRoot = realpathSync.native(event.cwd);
    paths = writePaths(event).flatMap((file) => {
      let absolute = path.resolve(eventRoot, file);
      if (path.isAbsolute(file)) {
        const fromEvent = path.relative(path.resolve(event.cwd), file);
        if (fromEvent !== '..' && !fromEvent.startsWith('..' + path.sep) && !path.isAbsolute(fromEvent))
          absolute = path.resolve(eventRoot, fromEvent);
      }
      const relative = normalize(path.relative(realRoot, absolute));
      const physical = normalize(path.relative(realRoot, physicalPath(absolute)));
      return [relative, physical];
    });
  } catch { return '変更対象の実パスを確認できません。'; }
  if (!paths.length || paths.some((p) => p === '..' || p.startsWith('../') || path.isAbsolute(p) || /(?:^|\/)\.git(?:\/|$)/i.test(p)))
    return '変更対象のパスを確認できません。';
  for (const p of paths) {
    if (isRecord(p)) {
      const permitted = role === 'specification' ? ['proposal.json', 'seal.json', 'review-implementation.json']
        : role === 'implementation' ? ['review-proposal.json', 'submit.json'] : role === 'main' ? ['finalize.json', 'publish.json'] : [];
      if (!permitted.includes(p.toLowerCase().slice(directory.length + 1))) return '承認記録の編集担当が不正です。';
    } else if (isDesign(p)) {
      if (role !== 'specification' || !state.proposalReview) return '修正案の承認前に設計書を変更できません。';
    } else if (role !== 'implementation' || !state.design) return '設計確定前に実装を変更できません。';
  }
  return null;
}
function lock(directoryPath, key, operation) {
  mkdirSync(directoryPath, { recursive: true, mode: 0o700 });
  const lockPath = path.join(directoryPath, key + '.lock');
  const deadline = Date.now() + 1500;
  while (true) {
    try { mkdirSync(lockPath); break; } catch (error) {
      if (error.code !== 'EEXIST' || Date.now() >= deadline) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);
    }
  }
  try { return operation(path.join(directoryPath, key + '.json')); }
  finally { rmSync(lockPath, { recursive: true, force: true }); }
}
export function processWorkflowEvent(event, kind, storage = path.join(tmpdir(), 'tidyin-cross-review')) {
  const originalCwd = event?.cwd;
  const requestedCwd = event?.tool_input?.workdir && typeof originalCwd === 'string' ? path.resolve(originalCwd, event.tool_input.workdir) : originalCwd;
  let root = requestedCwd;
  if (typeof requestedCwd === 'string') {
    const result = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: requestedCwd, env: gitEnvironment(), encoding: 'utf8' });
    if (result.status === 0) root = result.stdout.trim();
  }
  if (!valid(event?.session_id) || !valid(event?.turn_id)) {
    if (kind === 'pre-tool-use') return isReadOnlyShell(event?.tool_input?.command) ? null : '指示識別子がありません。';
    return kind === 'stop' ? { decision: 'block', reason: '指示識別子がありません。' } : null;
  }
  const key = hash(event.session_id);
  return lock(storage, key, (file) => {
    let state = read(file);
    const save = () => {
      const temp = file + '.' + process.pid + '.tmp'; writeFileSync(temp, JSON.stringify(state), { mode: 0o600 }); renameSync(temp, file);
      if (state.audit.length && typeof root === 'string' && state.root === root) {
        const folder = path.join(root, directory); mkdirSync(folder, { recursive: true });
        writeFileSync(path.join(folder, 'audit.json'), JSON.stringify({ turnId: state.turnId, events: state.audit }, null, 2), { mode: 0o600 });
      }
    };
    if (kind === 'user-prompt-submit') {
      if (valid(event.agent_id) || roles.some((role) => state?.roles?.[role]?.turn === event.turn_id)) return {};
      if (state?.continuation && event.prompt === state.continuation.reason) {
        state.turnId = event.turn_id; delete state.continuation;
      } else {
        state = { root, turnId: event.turn_id, informational: isInformationalPrompt(event.prompt), roles: {}, audit: [] };
      }
      save();
      return { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: 'specification が修正案を作成し、implementation が根拠をレビューします。承認後に設計を確定し、実装・検証・逆方向レビュー・最終確認を順に行ってください。' } };
    }
    if (state && state.root !== root) return kind === 'pre-tool-use' ? '承認記録と作業ツリーが一致しません。' : null;
    if (!state) return kind === 'pre-tool-use' ? workflowDenial(event, null) : kind === 'stop' ? { decision: 'block', reason: '承認記録がありません。' } : null;
    if (kind === 'subagent-start' && roles.includes(event.agent_type) && valid(event.agent_id)) {
      if (roles.some((name) => name !== event.agent_type && state.roles[name]?.id === event.agent_id)) return null;
      if (state.roles[event.agent_type] && state.roles[event.agent_type].id !== event.agent_id) {
        delete state.proposalReview; invalidate(state, 'design', '担当が変更されました');
      }
      state.roles[event.agent_type] = { id: event.agent_id, turn: event.turn_id };
      audit(state, 'start', event.agent_type); save(); return null;
    }
    if (kind === 'subagent-stop') {
      audit(state, 'stop', roleFor(event, state)); save(); return null;
    }
    if (kind === 'pre-tool-use') { const reason = workflowDenial(event, state, root); save(); return reason; }
    if (kind === 'stop') {
      if (state.informational) return null;
      refresh(state, root);
      if (state.final && state.final === fingerprint(root)) { save(); return null; }
      const reason = '段階承認が未完了です。承認記録と検証結果を確認してください。識別子: ' + Date.now();
      state.continuation = { reason }; save(); return { decision: 'block', reason };
    }
    return null;
  });
}
export function isInformationalPrompt(prompt) {
  return typeof prompt === 'string' && prompt.length <= 80 && /^(?:進捗(?:は|を教えて)?|今の進捗(?:は)?|現在の進捗(?:は)?|どう(?:なってる)?|ok|okay|はい|了解|ありがとう(?:ございます)?)[？?！!。\s]*$/i.test(prompt.trim());
}
