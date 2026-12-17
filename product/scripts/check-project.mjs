import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { argumentLabels, checkSwift } from './swift-preflight.mjs';

const rootIndex = process.argv.indexOf('--root');
const root = rootIndex < 0 ? fileURLToPath(new URL('../', import.meta.url)) : path.resolve(process.argv[rootIndex + 1]);
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const json = (file) => JSON.parse(read(file));
const errors = [];
function walk(dir) {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = path.posix.join(dir, entry.name);
    return entry.isDirectory() ? walk(file) : entry.isFile() ? [file] : [];
  });
}
function location(file, source, offset) {
  return file + ':' + (source.slice(0, offset).split('\n').length);
}
const contracts = json('native-podspecs/swift-api-contracts.json').contracts;
const nativeFiles = walk('modules').filter((file) => file.endsWith('.swift'));
for (const file of nativeFiles) {
  const source = read(file);
  for (const error of checkSwift(source, contracts)) errors.push(location(file, source, error.offset) + ' ' + error.message);
}

const nativeModule = read('modules/tidyin-files/ios/TidyinFilesModule.swift');
const moduleName = /\bName\("([^"]+)"\)/.exec(nativeModule)?.[1];
const methods = new Map();
for (const match of nativeModule.matchAll(/^\s*(AsyncFunction|Function|Events)\("([^"]+)"\)\s*\{/gm)) {
  if (match[1] === 'Events') continue;
  const tail = nativeModule.slice(match.index + match[0].length);
  const params = /^\s*\(([\s\S]*?)\)\s*(?:->[^{}\n]+)?\s*in\b/.exec(tail)?.[1];
  const labels = params === undefined ? null : argumentLabels('(' + params + ')', 0);
  const promise = params?.split(',').filter((part) => /:\s*Promise\s*$/.test(part)).length ?? 0;
  methods.set(match[2], { arity: labels === null ? null : labels.length - promise, async: match[1] === 'AsyncFunction' });
}
const events = new Set([...nativeModule.matchAll(/\bEvents\("([^"]+)"\)/g)].map((match) => match[1]));

const jsFiles = ['app.config.js', 'withArchivePods.js', 'eslint.config.cjs',
  ...walk('app'), ...walk('src'), ...walk('scripts'), ...walk('tests'), ...walk('modules')]
  .filter((file) => /\.(?:[cm]?js|tsx?)$/.test(file));
for (const file of jsFiles) {
  const source = read(file);
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  for (const diagnostic of ast.parseDiagnostics ?? []) {
    errors.push(location(file, source, diagnostic.start ?? 0) + ' ' + ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '));
  }
  const aliases = new Map();
  for (const statement of ast.statements) {
    if (ts.isTypeAliasDeclaration(statement) && ts.isTypeLiteralNode(statement.type)) aliases.set(statement.name.text, statement.type);
  }
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) &&
      ['requireNativeModule', 'requireOptionalNativeModule'].includes(node.expression.text) &&
      node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
      const name = node.arguments[0].text;
      if (name !== moduleName) errors.push(location(file, source, node.getStart(ast)) + ' 未登録のネイティブモジュール ' + name);
      const type = node.typeArguments?.[0];
      const shape = type && ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName) ? aliases.get(type.typeName.text) : undefined;
      if (!shape) errors.push(location(file, source, node.getStart(ast)) + ' ネイティブ型は同じファイルの型定義が必要です');
      for (const member of shape?.members ?? []) {
        if (!ts.isPropertySignature(member) || !member.name || !ts.isIdentifier(member.name)) continue;
        const method = member.name.text;
        if (method === 'addListener') {
          const eventNames = [];
          const collect = (part) => {
            if (ts.isLiteralTypeNode(part) && ts.isStringLiteral(part.literal)) eventNames.push(part.literal.text);
            ts.forEachChild(part, collect);
          };
          if (member.type) collect(member.type);
          for (const event of eventNames) if (!events.has(event)) errors.push(file + ' 未登録のネイティブイベント ' + event);
          continue;
        }
        const native = methods.get(method);
        if (!native) { errors.push(file + ' 未登録のネイティブ関数 ' + method); continue; }
        if (member.type && ts.isFunctionTypeNode(member.type) && native.arity !== null) {
          const required = member.type.parameters.filter((p) => !p.questionToken && !p.initializer).length;
          if (required !== native.arity) errors.push(file + ' 引数数が不一致 ' + method + ' TS=' + required + ' Swift=' + native.arity);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
}
const jsSyntax = spawnSync(process.execPath, [
  '--experimental-vm-modules', '--disable-warning=ExperimentalWarning',
  fileURLToPath(new URL('./check-js-syntax.mjs', import.meta.url)),
], { cwd: root, input: JSON.stringify(jsFiles.filter((file) => /\.[cm]?js$/.test(file))), encoding: 'utf8' });
if (jsSyntax.error || jsSyntax.status !== 0) errors.push('JavaScript 構文エラー ' + (jsSyntax.stderr || jsSyntax.error?.message || ''));

const config = json('app.json').expo;
for (const file of [...walk('modules'), ...walk('src'), ...walk('locales'), ...walk('native-podspecs')]) {
  if (!/\.(json|xcstrings)$/.test(file)) continue;
  try { json(file); } catch { errors.push(file + ' JSON 形式が不正です'); }
}
for (const ref of Object.values(config.locales ?? {})) {
  if (typeof ref !== 'string' || !existsSync(path.resolve(root, ref))) errors.push('存在しないロケール参照 ' + ref);
}
for (const ref of [config.icon, config.splash?.image, config.ios?.icon].filter(Boolean)) {
  if (typeof ref !== 'string' || !existsSync(path.resolve(root, ref))) errors.push('存在しない画像参照 ' + ref);
}
for (const file of ['src/localization.generated.json', 'locales/ja.json', 'locales/en.json']) {
  if (!existsSync(path.join(root, file))) errors.push('必要な生成ファイルがありません ' + file);
}
if (errors.length) {
  for (const error of errors) console.error('[project-check] ' + error);
  process.exitCode = 1;
} else console.log('[project-check] JS 構文、Swift 構造・登録 API、ネイティブ橋渡し、設定参照に合格しました');
