import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkGovernance } from '../scripts/check-governance.mjs';

function validHooksConfig() {
  const events = [
    ['SessionStart', 'session-start', '*'],
    ['PreToolUse', 'pre-tool-use', 'Bash|exec_command|apply_patch|Edit|Write|mcp__.*'],
    ['UserPromptSubmit', 'user-prompt-submit'],
    ['SubagentStart', 'subagent-start', 'specification|implementation'],
    ['SubagentStop', 'subagent-stop', 'specification|implementation'],
    ['Stop', 'stop'],
  ];
  const hooks = {};
  for (const [event, operation, matcher] of events) {
    const handler = {
      type: 'command',
      command: 'node "${PLUGIN_ROOT}/hooks/router.mjs" ' + operation,
      commandWindows: 'powershell -NoProfile -Command "node (Join-Path $env:PLUGIN_ROOT \'hooks/router.mjs\') ' + operation + '"',
      timeout: 5,
    };
    hooks[event] = [{ ...(matcher ? { matcher } : {}), hooks: [handler] }];
  }
  return { description: 'tidyin governance fixture', hooks };
}

function withFixture(callback) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tidyin-governance-'));
  try {
    mkdirSync(path.join(root, 'spec'), { recursive: true });
    writeFileSync(path.join(root, 'spec', 'DECISION_REGISTER.json'), JSON.stringify({ version: 1, decisions: [] }));
    writeFileSync(path.join(root, 'spec', 'INDEX.md'), '# Index\n');
    writeFileSync(path.join(root, 'spec', 'TRACEABILITY.json'), JSON.stringify({ version: 1, entries: [] }));
    mkdirSync(path.join(root, 'ai', 'hooks'), { recursive: true });
    mkdirSync(path.join(root, '.codex', 'rules'), { recursive: true });
    mkdirSync(path.join(root, '.codex', 'agents'), { recursive: true });
    mkdirSync(path.join(root, 'ai', 'skills', 'tidyin-development'), { recursive: true });
    mkdirSync(path.join(root, '.agents', 'plugins'), { recursive: true });
    writeFileSync(path.join(root, "ai", "plugin.json"), JSON.stringify({"$schema":"https://agent-plugins.org/schemas/1.0.0/plugin.schema.json","name":"tidyin-development","version":"0.1.0","description":"tidyin development workflows","extensions":{"com.openai":{"hooks":"./hooks/hooks.json"}}}));
    writeFileSync(path.join(root, ".agents", "plugins", "marketplace.json"), JSON.stringify({"name":"tidyin-control","interface":{"displayName":"tidyin Control"},"plugins":[{"name":"tidyin-development","source":{"source":"local","path":"./ai"},"policy":{"installation":"AVAILABLE","authentication":"ON_INSTALL"},"category":"Productivity"}]}));
    writeFileSync(path.join(root, 'ai', 'hooks', 'hooks.json'), JSON.stringify(validHooksConfig()));
    writeFileSync(path.join(root, 'ai', 'hooks', 'router.mjs'), '');
    writeFileSync(path.join(root, 'ai', 'hooks', 'session-start.mjs'), '');
    writeFileSync(path.join(root, 'ai', 'hooks', 'pre-tool-use.mjs'), '');
    writeFileSync(path.join(root, 'ai', 'hooks', 'workflow-event.mjs'), '');
    writeFileSync(path.join(root, 'ai', 'hooks', 'workflow-state.mjs'), '');
    writeFileSync(path.join(root, 'ai', 'hooks', 'workflow-command.mjs'), '');
    writeFileSync(path.join(root, 'ai', 'hooks', 'workflow-publish.mjs'), '');
    writeFileSync(path.join(root, '.codex', 'config.toml'), '[agents]\nenabled = true\nmax_concurrent_threads_per_session = 2\n');
    for (const role of ['specification', 'implementation']) {
      writeFileSync(path.join(root, '.codex', 'agents', `tidyin-${role}.toml`),
        `name = "${role}"\ndescription = "Fixture for ${role}"\ndeveloper_instructions = """\n独立レビュー\n"""\n`);
    }
    writeFileSync(path.join(root, '.codex', 'rules', 'tidyin.rules'), 'prefix_rule()');
    writeFileSync(path.join(root, 'ai', 'skills', 'tidyin-development', 'SKILL.md'), '---\nname: tidyin-development\ndescription: Use for tidyin work.\n---\n');
    callback(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('既存の相対・リポジトリ起点リンクを通す', () => {
  withFixture((root) => {
    writeFileSync(path.join(root, 'README.md'), '[仕様](spec/README.md)');
    writeFileSync(path.join(root, 'spec', 'README.md'), '本文');
    writeFileSync(path.join(root, 'spec', 'INDEX.md'), '[仕様](README.md)\n');
    assert.deepEqual(checkGovernance(root).errors, []);
  });
});

test('外部URLと見出しリンクを参照先検査から除く', () => {
  withFixture((root) => {
    writeFileSync(path.join(root, 'README.md'), '[外部](https://example.com) [見出し](#section)');
    assert.deepEqual(checkGovernance(root).errors, []);
  });
});

test('欠落したプロジェクト内ファイルを失敗させる', () => {
  withFixture((root) => {
    writeFileSync(path.join(root, 'AGENTS.md'), '[ブランチ運用](spec/BRANCH_STRATEGY.md)');
    const result = checkGovernance(root);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0], /AGENTS\.md:1/);
    assert.match(result.errors[0], /参照先がありません/);
  });
});

test('決定事項の必須メタデータ欠落を失敗させる', () => {
  withFixture((root) => {
    writeFileSync(path.join(root, 'spec', 'DECISION_REGISTER.json'), JSON.stringify({
      version: 1,
      decisions: [{ id: 'DEC-1', decision: '方針', decision_date: '2026-12-19' }],
    }));
    const result = checkGovernance(root);
    assert.ok(result.errors.some((error) => error.includes('grounds が未記入')));
    assert.ok(result.errors.some((error) => error.includes('formal_targets')));
    assert.ok(result.errors.some((error) => error.includes('integration_status が未記入')));
  });
});

test('決定事項台帳そのものがない場合は失敗させる', () => {
  withFixture((root) => {
    rmSync(path.join(root, 'spec', 'DECISION_REGISTER.json'));
    const result = checkGovernance(root);
    assert.ok(result.errors.some((error) => error.includes('決定事項台帳がありません')));
  });
});

test('索引にない仕様書を検出する', () => {
  withFixture((root) => {
    writeFileSync(path.join(root, 'spec', 'NEW_SPEC.md'), '# New\n');
    const result = checkGovernance(root);
    assert.ok(result.errors.some((error) => error.replaceAll('\\', '/').includes('仕様書が索引にありません (spec/NEW_SPEC.md)')));
  });
});

test('仕様IDの追跡漏れと参照先欠落を検出する', () => {
  withFixture((root) => {
    writeFileSync(path.join(root, 'spec', 'REQUIREMENTS.md'), '| F01 | Item | text |\n');
    writeFileSync(path.join(root, 'spec', 'INDEX.md'), '[要件](REQUIREMENTS.md)\n');
    const result = checkGovernance(root);
    assert.ok(result.errors.some((error) => error.includes('仕様IDの対応がありません (F01)')));
  });
});

test('追跡先に存在しないパスを検出する', () => {
  withFixture((root) => {
    writeFileSync(path.join(root, 'spec', 'REQUIREMENTS.md'), '| F01 | Item | text |\n');
    writeFileSync(path.join(root, 'spec', 'INDEX.md'), '[要件](REQUIREMENTS.md)\n');
    writeFileSync(path.join(root, 'spec', 'TRACEABILITY.json'), JSON.stringify({ version: 1, entries: [
      { id: 'F01', source: 'spec/REQUIREMENTS.md', code_paths: ['missing'], test_paths: [], evidence_paths: [] },
    ] }));
    const result = checkGovernance(root);
    assert.ok(result.errors.some((error) => error.includes('参照先がありません (missing)')));
  });
});

test('未作成の正式反映先が残る場合は失敗させる', () => {
  withFixture((root) => {
    writeFileSync(path.join(root, 'spec', 'DECISION_REGISTER.json'), JSON.stringify({
      version: 1,
      decisions: [{
        id: 'DEC-1', decision: '方針', decision_date: '2026-12-19', grounds: '根拠', source: '履歴',
        formal_targets: ['spec/MISSING.md'], reflection_status: 'reflected', verification_status: 'not_run',
        git_status: 'uncommitted', integration_status: 'not_integrated',
      }],
    }));
    const result = checkGovernance(root);
    assert.ok(result.errors.some((error) => error.includes('正式反映先が確認できません')));
  });
});

test('Plugin設定とrouterの欠落を検出する', () => {
  withFixture((root) => {
    for (const relative of ['ai/plugin.json', '.agents/plugins/marketplace.json', 'ai/hooks/router.mjs']) {
      rmSync(path.join(root, relative));
      assert.ok(checkGovernance(root).errors.some((error) => error.startsWith(relative + ':')));
    }
  });
});
test('Plugin設定とHook経路の不整合を検出する', () => {
  withFixture((root) => {
    for (const relative of ['ai/plugin.json', '.agents/plugins/marketplace.json', 'ai/hooks/hooks.json']) {
      writeFileSync(path.join(root, relative), '{}');
      assert.ok(checkGovernance(root).errors.some((error) => error.startsWith(relative + ':')));
    }
  });
});

test('Hook matcherと実行コマンドの個別破損を検出する', () => {
  for (const event of ['SessionStart', 'PreToolUse']) {
    for (const field of ['matcher', 'command', 'commandWindows', 'async', 'timeout']) {
      withFixture((root) => {
        const config = validHooksConfig();
        const group = config.hooks[event][0];
        if (field === 'matcher') group.matcher = 'never-matches';
        else if (field === 'async') group.hooks[0].async = true;
        else if (field === 'timeout') group.hooks[0].timeout = 1;
        else group.hooks[0][field] = 'echo hooks/router.mjs ' + (event === 'SessionStart' ? 'session-start' : 'pre-tool-use');
        writeFileSync(path.join(root, 'ai/hooks/hooks.json'), JSON.stringify(config));
        assert.ok(checkGovernance(root).errors.some((error) => error.includes(event + ' router設定が不整合')));
      });
    }
  }
});
