import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { processWorkflowEvent } from './workflow-state.mjs';

const bypassPatterns = [
  { expression: /\bgit(?:\.exe)?\b[^\r\n;]*\bpush\b[^\r\n;]*--no-verify\b/i, reason: 'git push --no-verify は品質ゲートを迂回するため禁止です。pre-pushを通してください。' },
  { expression: /\bgit(?:\.exe)?\b[^\r\n;]*\bpush\b[^\r\n;]*--force(?:-with-lease)?\b/i, reason: 'force push は履歴を破壊するため禁止です。' },
  { expression: /\bgit(?:\.exe)?\b[^\r\n;]*\bpush\b[^\r\n;]*\s-f(?:\s|$)/i, reason: 'force push は履歴を破壊するため禁止です。' },
  { expression: /\bgit(?:\.exe)?\b(?=[^\r\n;]*\bpush\b)[^\r\n;]*-c\s+core\.hookspath\s*=/i, reason: '一時的なhooksPath変更でpre-pushを迂回する操作は禁止です。' },
];

export function inspectToolCall(event) {
  const tool = String(event?.tool_name ?? '');
  if (!/^(?:Bash|exec_command)$/i.test(tool)) return null;
  const command = event?.tool_input?.command ?? event?.tool_input?.cmd ?? '';
  if (typeof command !== 'string') return null;
  for (const item of bypassPatterns) {
    if (item.expression.test(command)) return item.reason;
  }
  return null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  let eventText = '';
  for await (const chunk of process.stdin) eventText += chunk;
  try {
    const event = JSON.parse(eventText);
    const reason = inspectToolCall(event) ?? processWorkflowEvent(event, 'pre-tool-use');
    if (reason) {
      console.log(JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: reason,
        },
      }));
    }
  } catch (error) {
    // A malformed hook event should be visible in logs, but the Codex hook protocol is fail-open.
    console.error(`[tidyin-hook] eventを解析できません: ${error.message}`);
    process.exitCode = 1;
  }
}
