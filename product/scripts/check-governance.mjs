import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareSpecMirror } from './sync-spec-mirror.mjs';

const defaultRoot = fileURLToPath(new URL('../../', import.meta.url));
const ignoredDirectories = new Set(['.git', 'node_modules', '.expo', 'Pods', 'build', 'dist']);

function markdownFiles(directory, root, files = []) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && ignoredDirectories.has(entry.name)) continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) markdownFiles(absolute, root, files);
    else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) files.push(path.relative(root, absolute));
  }
  return files;
}

function parseLinkTarget(rawTarget) {
  let target = rawTarget.trim();
  if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1);
  try { target = decodeURIComponent(target); } catch { /* Keep malformed escapes visible to the path check. */ }
  return target;
}

function isExternalTarget(target) {
  return /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target) || target.startsWith('#');
}

function resolveProjectTarget(target, sourceFile, root) {
  const fileTarget = target.split(/[?#]/, 1)[0];
  if (!fileTarget) return null;
  if (/^[a-z]:[\\/]/i.test(fileTarget) || fileTarget.startsWith('\\\\')) return null;
  const rootRelative = fileTarget.startsWith('/') || fileTarget.startsWith('\\');
  const cleanTarget = fileTarget.replace(/^[\\/]+/, '').replaceAll('/', path.sep);
  return rootRelative
    ? path.resolve(root, cleanTarget)
    : path.resolve(root, path.dirname(sourceFile), cleanTarget);
}

export function checkGovernance(root = defaultRoot) {
  const absoluteRoot = path.resolve(root);
  const errors = [];
  const files = markdownFiles(absoluteRoot, absoluteRoot).sort();

  for (const sourceFile of files) {
    const content = readFileSync(path.join(absoluteRoot, sourceFile), 'utf8');
    const lines = content.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const targets = [];
      const inline = /!?\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+[^)]*)?\s*\)/g;
      const definitions = /^\s*\[[^\]]+\]:\s*(<[^>]+>|\S+)/g;
      for (const match of line.matchAll(inline)) targets.push(match[1]);
      for (const match of line.matchAll(definitions)) targets.push(match[1]);

      for (const rawTarget of targets) {
        const target = parseLinkTarget(rawTarget);
        if (isExternalTarget(target)) continue;
        const absoluteTarget = resolveProjectTarget(target, sourceFile, absoluteRoot);
        if (!absoluteTarget) continue;
        const relativeTarget = path.relative(absoluteRoot, absoluteTarget);
        if (relativeTarget.startsWith('..') || path.isAbsolute(relativeTarget)) {
          errors.push(`${sourceFile}:${index + 1}: プロジェクト外への参照です (${target})`);
        } else if (!existsSync(absoluteTarget)) {
          errors.push(`${sourceFile}:${index + 1}: 参照先がありません (${target})`);
        } else if (!statSync(absoluteTarget).isFile() && !statSync(absoluteTarget).isDirectory()) {
          errors.push(`${sourceFile}:${index + 1}: 参照先を確認できません (${target})`);
        }
      }
    }
  }

  const ledgerPath = path.join(absoluteRoot, 'spec', 'DECISION_REGISTER.json');
  if (!existsSync(ledgerPath)) {
    errors.push('spec/DECISION_REGISTER.json: 決定事項台帳がありません');
  } else {
    try {
      const ledger = JSON.parse(readFileSync(ledgerPath, 'utf8'));
      if (ledger.version !== 1 || !Array.isArray(ledger.decisions)) throw new Error('version と decisions 配列が必要です');
      const required = ['id', 'decision', 'decision_date', 'grounds', 'source', 'formal_targets', 'reflection_status',
        'verification_status', 'git_status', 'integration_status'];
      const seen = new Set();
      for (const [index, decision] of ledger.decisions.entries()) {
        for (const field of required) {
          if (!(field in decision) || (typeof decision[field] === 'string' && decision[field].trim() === '')) {
            errors.push(`spec/DECISION_REGISTER.json: decisions[${index}].${field} が未記入です`);
          }
        }
        if (typeof decision.id === 'string') {
          if (seen.has(decision.id)) errors.push(`spec/DECISION_REGISTER.json: ID が重複しています (${decision.id})`);
          seen.add(decision.id);
        }
        for (const field of ['formal_targets']) {
          if (field in decision && (!Array.isArray(decision[field]) || decision[field].length === 0)) {
            errors.push(`spec/DECISION_REGISTER.json: decisions[${index}].${field} は空にできません`);
          }
          if (field in decision && Array.isArray(decision[field]) && decision.reflection_status === 'reflected') {
            for (const target of decision[field]) {
              if (typeof target !== 'string' || !target.trim()) {
                errors.push(`spec/DECISION_REGISTER.json: decisions[${index}].formal_targets に空でないパスが必要です`);
                continue;
              }
              const absoluteTarget = path.resolve(absoluteRoot, target);
              const relativeTarget = path.relative(absoluteRoot, absoluteTarget);
              if (relativeTarget.startsWith('..') || path.isAbsolute(relativeTarget) || !existsSync(absoluteTarget)) {
                errors.push(`spec/DECISION_REGISTER.json: decisions[${index}] の正式反映先が確認できません (${target})`);
              }
            }
          }
        }
      }
    } catch (error) {
      errors.push(`spec/DECISION_REGISTER.json: JSONまたは台帳形式が不正です (${error.message})`);
    }
  }

  const indexPath = path.join(absoluteRoot, 'spec', 'INDEX.md');
  if (!existsSync(indexPath)) {
    errors.push('spec/INDEX.md: 仕様索引がありません');
  } else {
    const indexText = readFileSync(indexPath, 'utf8');
    const indexed = new Set(Array.from(indexText.matchAll(/\[[^\]]+\]\(([^)]+\.md)(?:#[^)]*)?\)/g), (match) =>
      path.posix.normalize(path.posix.join('spec', match[1].replaceAll('\\', '/')))));
    for (const sourceFile of files.filter((file) => file.replaceAll('\\', '/').startsWith('spec/')
      && file.replaceAll('\\', '/') !== 'spec/INDEX.md')) {
      if (!indexed.has(path.posix.normalize(sourceFile.replaceAll('\\', '/')))) {
        errors.push(`spec/INDEX.md: 仕様書が索引にありません (${sourceFile})`);
      }
    }
  }

  const traceabilityPath = path.join(absoluteRoot, 'spec', 'TRACEABILITY.json');
  if (!existsSync(traceabilityPath)) {
    errors.push('spec/TRACEABILITY.json: 仕様追跡台帳がありません');
  } else {
    try {
      const traceability = JSON.parse(readFileSync(traceabilityPath, 'utf8').replace(/^\uFEFF/, ''));
      if (traceability.version !== 1 || !Array.isArray(traceability.entries)) {
        throw new Error('version と entries 配列が必要です');
      }
      const definitions = new Map([
        ['F', ['spec/REQUIREMENTS.md', /^\|\s*(F\d{2})\s*\|/gm]],
        ['V', ['spec/TBD.md', /^\|\s*(V\d{2})\s*\|/gm]],
        ['U', ['spec/UI_DESIGN.md', /^\|\s*(U\d{2})\s*\|/gm]],
        ['T', ['spec/TEST_SPEC.md', /^\|\s*(T\d{2})\s*\|/gm]],
      ]);
      const expectedSources = new Map();
      for (const [, [sourceFile, expression]] of definitions) {
        const sourcePath = path.join(absoluteRoot, sourceFile);
        if (!existsSync(sourcePath)) continue;
        const sourceText = readFileSync(sourcePath, 'utf8');
        for (const match of sourceText.matchAll(expression)) expectedSources.set(match[1], sourceFile);
      }
      const expectedIds = new Set(expectedSources.keys());
      const mappedIds = new Set();
      for (const [index, entry] of traceability.entries.entries()) {
        if (typeof entry.id !== 'string' || !/^[FVUT]\d{2}$/.test(entry.id)) {
          errors.push(`spec/TRACEABILITY.json: entries[${index}].id が不正です`);
          continue;
        }
        if (mappedIds.has(entry.id)) errors.push(`spec/TRACEABILITY.json: ID が重複しています (${entry.id})`);
        mappedIds.add(entry.id);
        if (typeof entry.source !== 'string' || expectedSources.get(entry.id) !== entry.source) {
          errors.push(`spec/TRACEABILITY.json: 定義元またはsourceの対応が不正です (${entry.id})`);
        }
        const validStatuses = new Set(['pending_audit', 'covered', 'partial', 'open', 'resolved']);
        if (!validStatuses.has(entry.status)) errors.push(`spec/TRACEABILITY.json: statusが不正です (${entry.id})`);
        if ((entry.type === 'feature' || entry.type === 'ui')
          && (!Array.isArray(entry.code_paths) || entry.code_paths.length === 0
            || !Array.isArray(entry.test_paths) || entry.test_paths.length === 0)) {
          errors.push(`spec/TRACEABILITY.json: 実装要件のcode_paths/test_pathsが不足しています (${entry.id})`);
        }
        for (const field of ['code_paths', 'test_paths', 'evidence_paths']) {
          if (!Array.isArray(entry[field])) {
            errors.push(`spec/TRACEABILITY.json: entries[${index}].${field} は配列が必要です (${entry.id})`);
            continue;
          }
          for (const target of entry[field]) {
            const targetPath = path.resolve(absoluteRoot, target);
            const relativeTarget = path.relative(absoluteRoot, targetPath);
            if (relativeTarget.startsWith('..') || path.isAbsolute(relativeTarget) || !existsSync(targetPath)) {
              errors.push(`spec/TRACEABILITY.json: ${entry.id} の参照先がありません (${target})`);
            }
          }
        }
      }
      for (const id of expectedIds) if (!mappedIds.has(id)) errors.push(`spec/TRACEABILITY.json: 仕様IDの対応がありません (${id})`);
      for (const id of mappedIds) if (!expectedIds.has(id)) errors.push(`spec/TRACEABILITY.json: 仕様に存在しないIDです (${id})`);
    } catch (error) {
      errors.push(`spec/TRACEABILITY.json: JSONまたは台帳形式が不正です (${error.message})`);
    }
  }

  if (process.env.TIDYIN_SPEC_MIRROR) {
    try {
      const mirror = compareSpecMirror(path.join(absoluteRoot, 'spec'), process.env.TIDYIN_SPEC_MIRROR);
      for (const error of mirror.errors) errors.push(`spec mirror: ${error}`);
    } catch (error) {
      errors.push(`spec mirror: 同期状態を確認できません (${error.message})`);
    }
  }

  for (const [relative, validate] of [
    ['ai/plugin.json', (value) => value.name === 'tidyin-development' && value.extensions?.['com.openai']?.hooks === './hooks/hooks.json'],
    ['.agents/plugins/marketplace.json', (value) => value.name === 'tidyin-control' && Array.isArray(value.plugins) && value.plugins.some((plugin) => plugin.name === 'tidyin-development' && plugin.source?.source === 'local' && plugin.source?.path === './ai')],
  ]) {
    try {
      const value = JSON.parse(readFileSync(path.join(absoluteRoot, relative), 'utf8').replace(/^\uFEFF/, ''));
      if (!validate(value)) errors.push(`${relative}: Plugin設定が不整合です`);
    } catch (error) {
      errors.push(`${relative}: Plugin設定を読み込めません (${error.message})`);
    }
  }
  if (!existsSync(path.join(absoluteRoot, 'ai/hooks/router.mjs'))) errors.push('ai/hooks/router.mjs: ファイルがありません');

  const hooksConfigPath = path.join(absoluteRoot, 'ai', 'hooks', 'hooks.json');
  if (!existsSync(hooksConfigPath)) {
    errors.push('ai/hooks/hooks.json: Codex Hooksの設定がありません');
  } else {
    try {
      const hooksConfig = JSON.parse(readFileSync(hooksConfigPath, 'utf8').replace(/^\uFEFF/, ''));
      for (const eventName of ['SessionStart', 'PreToolUse', 'UserPromptSubmit', 'SubagentStart', 'SubagentStop', 'Stop']) {
        if (!Array.isArray(hooksConfig.hooks?.[eventName]) || hooksConfig.hooks[eventName].length === 0) {
          errors.push(`ai/hooks/hooks.json: ${eventName} Hookがありません`);
        } else {
          const hookNames = { SessionStart: 'session-start', PreToolUse: 'pre-tool-use', UserPromptSubmit: 'user-prompt-submit',
            SubagentStart: 'subagent-start', SubagentStop: 'subagent-stop', Stop: 'stop' };
          const matchers = { SessionStart: '*', PreToolUse: 'Bash|exec_command|apply_patch|Edit|Write|mcp__.*',
            SubagentStart: 'specification|implementation', SubagentStop: 'specification|implementation' };
          const hookName = hookNames[eventName];
          const expected = {
            matcher: matchers[eventName],
            command: 'node "${PLUGIN_ROOT}/hooks/router.mjs" ' + hookName,
            commandWindows: 'powershell -NoProfile -Command "node (Join-Path $env:PLUGIN_ROOT \'hooks/router.mjs\') ' + hookName + '"',
          };
          const groups = hooksConfig.hooks[eventName];
          if (groups.length !== 1 || groups[0].matcher !== expected.matcher || !Array.isArray(groups[0].hooks) || groups[0].hooks.length !== 1 || !groups[0].hooks.every((hook) => hook.type === 'command' && hook.command === expected.command && hook.commandWindows === expected.commandWindows && (hook.async === undefined || hook.async === false) && hook.timeout === 5)) {
            errors.push(`ai/hooks/hooks.json: ${eventName} router設定が不整合です`);
          }
        }
      }
    } catch (error) {
      errors.push(`ai/hooks/hooks.json: JSONが不正です (${error.message})`);
    }
  }
  for (const relative of ['ai/hooks/session-start.mjs', 'ai/hooks/pre-tool-use.mjs', 'ai/hooks/workflow-event.mjs',
    'ai/hooks/workflow-state.mjs', '.codex/rules/tidyin.rules', '.codex/config.toml']) {
    if (!existsSync(path.join(absoluteRoot, relative))) errors.push(`${relative}: ファイルがありません`);
  }
  const codexConfigPath = path.join(absoluteRoot, '.codex/config.toml');
  if (existsSync(codexConfigPath)) {
    const config = readFileSync(codexConfigPath, 'utf8');
    const agents = config.split(/^\[/m).find((section) => /^agents\][ \t]*\r?\n/.test(section)) ?? '';
    if (!/^enabled\s*=\s*true\s*$/m.test(agents) || !/^max_concurrent_threads_per_session\s*=\s*2\s*$/m.test(agents)) {
      errors.push('.codex/config.toml: 2担当の並列実行設定が不整合です');
    }
  }
  for (const role of ['specification', 'implementation']) {
    const relative = `.codex/agents/tidyin-${role}.toml`;
    const file = path.join(absoluteRoot, relative);
    if (!existsSync(file)) { errors.push(`${relative}: 担当定義がありません`); continue; }
    const definition = readFileSync(file, 'utf8');
    if (!new RegExp(`^name\\s*=\\s*"${role}"\\s*$`, 'm').test(definition)
      || !/^description\s*=\s*"\S.+"/m.test(definition)
      || !/^developer_instructions\s*=\s*"""/m.test(definition)
      || !definition.includes(role === 'specification' ? 'TIDYIN_SPECIFICATION_COMPLETE' : 'TIDYIN_IMPLEMENTATION_COMPLETE')) {
      errors.push(`${relative}: 担当定義が不整合です`);
    }
  }
  const skillPath = path.join(absoluteRoot, 'ai', 'skills', 'tidyin-development', 'SKILL.md');
  if (!existsSync(skillPath)) {
    errors.push('ai/skills/tidyin-development/SKILL.md: 開発Skillがありません');
  } else {
    const skill = readFileSync(skillPath, 'utf8');
    if (!/^name:\s*tidyin-development\s*$/m.test(skill) || !/^description:\s*\S.+$/m.test(skill)) {
      errors.push('ai/skills/tidyin-development/SKILL.md: nameとdescriptionが必要です');
    }
  }

  return { checkedFiles: files.length, errors };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const result = checkGovernance(process.argv[2] ?? defaultRoot);
  if (result.errors.length) {
    for (const error of result.errors) console.error(`[governance] ${error}`);
    console.error(`[governance] 失敗 ${result.errors.length} 件 / Markdown ${result.checkedFiles} ファイル`);
    process.exitCode = 1;
  } else {
    console.log(`[governance] 合格 Markdown ${result.checkedFiles} ファイル / 決定事項台帳を確認しました`);
  }
}
