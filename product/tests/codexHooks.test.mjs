import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectToolCall } from '../../.codex/hooks/pre-tool-use.mjs';

test('通常のfeatureブランチへのpushを許可する', () => {
  assert.equal(inspectToolCall({ tool_name: 'Bash', tool_input: { command: 'git push origin phase11_governance' } }), null);
});

test('pre-push検査の --no-verify 回避を拒否する', () => {
  assert.match(inspectToolCall({ tool_name: 'Bash', tool_input: { command: 'git push --no-verify origin phase11_governance' } }), /品質ゲート/);
});

test('force pushを拒否する', () => {
  assert.match(inspectToolCall({ tool_name: 'exec_command', tool_input: { command: 'git push -f origin develop' } }), /force push/);
  assert.match(inspectToolCall({ tool_name: 'Bash', tool_input: { command: 'git push --force-with-lease origin develop' } }), /force push/);
});

test('hooksPathを一時変更したpushを拒否する', () => {
  const reason = inspectToolCall({ tool_name: 'Bash', tool_input: { command: 'git -c core.hooksPath=NUL push origin develop' } });
  assert.match(reason, /hooksPath/);
});

test('Git以外のツール操作には介入しない', () => {
  assert.equal(inspectToolCall({ tool_name: 'mcp__github__push', tool_input: { command: 'git push --force' } }), null);
});
