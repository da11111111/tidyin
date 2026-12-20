import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const roles = ['specification', 'implementation'];
const markers = { specification: 'TIDYIN_SPECIFICATION_COMPLETE', implementation: 'TIDYIN_IMPLEMENTATION_COMPLETE' };
const defaultDirectory = path.join(tmpdir(), 'tidyin-codex-workflow');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const validId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 1024;

function readJson(file) {
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8'));
}

function writeJson(file, value) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

// Hooks can run concurrently. Serialize updates to a turn's state on disk.
function withLock(directory, key, operation) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const lock = path.join(directory, key + '.lock');
  const deadline = Date.now() + 1500;
  while (true) {
    try { mkdirSync(lock); break; } catch (error) {
      if (error.code !== 'EEXIST' || Date.now() >= deadline) throw error;
      let lockAge;
      try { lockAge = Date.now() - statSync(lock).mtimeMs; }
      catch (statError) { if (statError.code === 'ENOENT') continue; throw statError; }
      if (lockAge > 10000) {
        rmSync(lock, { recursive: true, force: true });
        continue;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);
    }
  }
  try { return operation(path.join(directory, key + '.json')); }
  finally { rmSync(lock, { recursive: true, force: true }); }
}

function turnKey(turnId) { return 'turn-' + hash(turnId); }
function pendingKey(sessionId) { return 'pending-' + hash(sessionId); }
function sessionKey(sessionId) { return 'session-' + hash(sessionId); }
function emptyTurn(turnId, informational = false) { return { turnId, informational, roles: {} }; }
function hasStarted(state) { return roles.every((role) => validId(state?.roles?.[role]?.agentId)); }
function allComplete(state) { return roles.every((role) => state?.roles?.[role]?.completed === true); }
function isMarker(message, marker) {
  return typeof message === 'string' && message.split(/\r?\n/).some((line) => line.trim() === marker);
}

// Only short, unambiguous status/acknowledgement messages bypass the Stop requirement.
// All prompts still require both roles before any write, commit or push.
export function isInformationalPrompt(prompt) {
  if (typeof prompt !== 'string' || prompt.length > 80 || /[\r\n]/.test(prompt)) return false;
  return /^(?:進捗(?:は|を教えて)?|今の進捗(?:は)?|現在の進捗(?:は)?|今(?:は)?何(?:を)?して(?:い)?る(?:の)?|今(?:は)?フェーズ(?:は)?(?:いくつ|何)|どう(?:なってる)?|ok|okay|はい|了解|ありがとう(?:ございます)?)[？?！!。\s]*$/i.test(prompt.trim());
}

function pruneOldState(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(directory)) {
    if (!/^(?:turn|pending|session)-[a-f0-9]{64}\.json$/.test(name)) continue;
    const file = path.join(directory, name);
    try { if (Date.now() - statSync(file).mtimeMs > 7 * 24 * 60 * 60 * 1000) rmSync(file, { force: true }); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

export function isReadOnlyShell(command) {
  if (typeof command !== 'string' || /[\r\n;|&<>\x60$(){}]|(?:^|\s)--(?:output|ext-diff|textconv|exec|config|pre|pre-glob|paginate|show-signature)(?:=|\s|$)/i.test(command)) return false;
  const text = command.trim();
  return /^(?:git(?:\.exe)?\s+(?:status|diff|log|show|ls-files|rev-parse)(?:\s|$)|git(?:\.exe)?\s+remote\s+get-url\s+origin(?:\s|$)|git(?:\.exe)?\s+branch\s+--show-current\s*$|(?:Get-Content|Get-ChildItem|Select-String|Get-Location|rg|cat|pwd|ls)(?:\s|$))/i.test(text);
}

function isCommitOrPush(command) {
  return typeof command === 'string' && command.split(/[\r\n;|&]+/)
    .some((part) => /\bgit(?:\.exe)?\b.*?\b(?:commit|push)\b/i.test(part));
}

export function workflowDenial(event, state) {
  const tool = String(event?.tool_name ?? '');
  const command = event?.tool_input?.command ?? event?.tool_input?.cmd;
  if (/^(?:Bash|exec_command)$/i.test(tool)) {
    if (isCommitOrPush(command) && !allComplete(state)) {
      return '両担当の完了記録がありません。仕様と実装の整合を確認してからコミット・pushしてください。';
    }
    if (isReadOnlyShell(command)) return null;
  } else if (!/^(?:apply_patch|Edit|Write)$/i.test(tool) && !/^mcp__/i.test(tool)) {
    return null;
  } else if (/^mcp__/i.test(tool) && /__(?:get|list|read|search|fetch|inspect)(?:_|$)/i.test(tool)) {
    return null;
  }
  return hasStarted(state) ? null : '仕様担当と実装担当の両方が開始するまで書込み・実装操作を実行できません。両担当へ同じ要件を渡して開始してください。';
}

export function processWorkflowEvent(event, kind, directory = defaultDirectory) {
  const turnId = event?.turn_id;
  if (!validId(turnId)) {
    if (kind === 'pre-tool-use') return workflowDenial(event, null);
    if (kind === 'stop') return { decision: 'block', reason: 'turn_id がないため両担当の完了を確認できません。実行環境とHooksを確認してください。' };
    return null;
  }
  if (kind === 'user-prompt-submit') {
    if (!validId(event.session_id)) throw new Error('session_id がありません');
    // A child can receive its own prompt. Never reset the parent turn for that event.
    if (validId(event.agent_id)) return {};
    const current = readJson(path.join(directory, sessionKey(event.session_id) + '.json'));
    const currentState = validId(current?.turnId) ? readJson(path.join(directory, turnKey(current.turnId) + '.json')) : null;
    // Older hook payloads may omit agent_id. An already registered child turn is safe to identify.
    if (roles.some((role) => currentState?.roles?.[role]?.childTurnId === turnId)) return {};
    pruneOldState(directory);
    const pending = withLock(directory, pendingKey(event.session_id), (pendingFile) => {
      const pending = readJson(pendingFile);
      rmSync(pendingFile, { force: true });
      return pending && typeof event.prompt === 'string' && event.prompt.trim() === pending.reason ? pending : null;
    });
    let state = emptyTurn(turnId, isInformationalPrompt(event.prompt));
    if (pending) {
      const previous = readJson(path.join(directory, turnKey(pending.turnId) + '.json'));
      if (previous?.turnId === pending.turnId) state = { ...previous, turnId };
    }
    withLock(directory, turnKey(turnId), (file) => writeJson(file, state));
    withLock(directory, sessionKey(event.session_id), (file) => writeJson(file, { turnId, previousTurnId: current?.turnId }));
    return {
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext: state.informational
          ? '状態の確認・回答のみです。変更を行う場合は通常の並列作業手順を適用してください。'
          : 'tidyin開発ではメインが要件を確定し、specification と implementation に同じ要件を渡して並列開始してください。双方の結果を待ち、仕様と実装の整合・検査を確認してください。',
      },
    };
  }
  // Child hooks have their own turn_id and the parent session_id. Resolve them
  // through the active root turn, and only trust a recorded child identity.
  let session = validId(event?.session_id) ? readJson(path.join(directory, sessionKey(event.session_id) + '.json')) : null;
  // If a legacy child prompt arrived before SubagentStart without agent_id, the
  // start event identifies its turn. Restore the still-active parent turn.
  if (kind === 'subagent-start' && roles.includes(event.agent_type) && session?.turnId === turnId && validId(session.previousTurnId)) {
    const candidate = readJson(path.join(directory, turnKey(session.previousTurnId) + '.json'));
    const provisional = readJson(path.join(directory, turnKey(turnId) + '.json'));
    if (candidate && !candidate.informational && !allComplete(candidate) && provisional && Object.keys(provisional.roles).length === 0) {
      session = { turnId: session.previousTurnId, previousTurnId: undefined };
      withLock(directory, sessionKey(event.session_id), (file) => writeJson(file, session));
    }
  }
  const rootTurnId = kind === 'subagent-start' || kind === 'subagent-stop' ? session?.turnId : turnId;
  let stateTurnId = rootTurnId;
  if (kind === 'pre-tool-use' && session?.turnId !== turnId) {
    const parent = validId(session?.turnId) ? readJson(path.join(directory, turnKey(session.turnId) + '.json')) : null;
    const child = roles.some((role) => parent?.roles?.[role]?.childTurnId === turnId
      && (!validId(event.agent_id) || parent.roles[role].agentId === event.agent_id));
    if (child) stateTurnId = session.turnId;
  }
  if (!validId(stateTurnId)) return kind === 'pre-tool-use' ? workflowDenial(event, null) : null;
  const result = withLock(directory, turnKey(stateTurnId), (file) => {
    const state = readJson(file);
    if (kind === 'pre-tool-use') return workflowDenial(event, state);
    if (kind === 'subagent-start' && roles.includes(event.agent_type) && validId(event.agent_id) && state?.turnId === stateTurnId) {
      state.roles[event.agent_type] = { agentId: event.agent_id, childTurnId: turnId, completed: false };
      writeJson(file, state);
    }
    const role = event?.agent_type;
    if (kind === 'subagent-stop' && roles.includes(role)
      && state?.turnId === stateTurnId && state.roles[role]?.agentId === event.agent_id
      && isMarker(event.last_assistant_message, markers[role])) {
      state.roles[role].completed = true;
      writeJson(file, state);
    }
    if (kind === 'stop' && !state?.informational && !allComplete(state)) {
      const reason = '両担当の完了記録を確認してください。仕様担当は TIDYIN_SPECIFICATION_COMPLETE、実装担当は TIDYIN_IMPLEMENTATION_COMPLETE を最終報告の単独行で返します。双方の結果と整合を確認してください。続行識別子: ' + randomUUID();
      return { decision: 'block', reason };
    }
    return null;
  });
  // Never acquire a session lock while holding a turn lock.
  if (kind === 'stop' && result?.decision === 'block' && validId(event.session_id)) {
    withLock(directory, pendingKey(event.session_id), (file) => writeJson(file, { turnId, reason: result.reason }));
  }
  return result;
}
