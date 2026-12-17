import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const manifestPath = 'native-podspecs/sources.json';
const read = (root, file) => readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

export function loadProject(root = projectRoot, installed = false) {
  const files = new Map();
  const add = (file) => files.set(file, read(root, file));
  for (const file of [manifestPath, 'package.json', 'package-lock.json', 'app.json', 'withArchivePods.js']) add(file);
  const manifest = JSON.parse(files.get(manifestPath));
  for (const pod of manifest.cocoapods) add('native-podspecs/' + pod.file);
  function walk(dir) {
    for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const file = path.posix.join(dir, entry.name);
      if (entry.isDirectory() && entry.name !== 'node_modules') walk(file);
      else if (entry.isFile() && /(?:\.swift|\.podspec|expo-module\.config\.json)$/.test(file)) add(file);
    }
  }
  walk('modules');
  if (installed) {
    for (const pod of manifest.npmPods) {
      add('node_modules/' + pod.package + '/package.json');
      add('node_modules/' + pod.package + '/' + pod.podspec);
    }
  }
  return files;
}

function compare(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const difference = (x[i] ?? 0) - (y[i] ?? 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

export function satisfies(version, requirement) {
  const match = /^(=|>=|<=|>|<|~>)?\s*(\d+(?:\.\d+)*)$/.exec(requirement.trim());
  if (!match || !/^\d+(?:\.\d+)*$/.test(version)) return false;
  const [, op = '=', target] = match;
  const c = compare(version, target);
  if (op === '~>') {
    const parts = target.split('.').map(Number);
    const index = Math.max(0, parts.length - 2);
    const upper = parts.slice(0, index + 1);
    upper[index]++;
    return c >= 0 && compare(version, upper.join('.')) < 0;
  }
  return ({ '=': c === 0, '>=': c >= 0, '<=': c <= 0, '>': c > 0, '<': c < 0 })[op];
}

function parseLocalPod(file, source, errors) {
  const pod = { file, dependencies: new Map() };
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith('#')) continue;
    const field = /^s\.(name|version|module_name)\s*=/.exec(line);
    if (field) {
      const value = /^s\.\w+\s*=\s*(['"])([^'"]+)\1\s*(?:#.*)?$/.exec(line);
      if (!value || pod[field[1]]) errors.push(file + ':' + (i + 1) + ' Pod 定義は単一の文字列が必要です');
      else pod[field[1]] = value[2];
    }
    if (/\bs(?:\.\w+)*\.dependency\b/.test(line)) {
      const dep = /^s\.dependency\s+(['"])([\w/-]+)\1((?:\s*,\s*(['"])[^'"]+\4)*)\s*(?:#.*)?$/.exec(line);
      if (!dep) { errors.push(file + ':' + (i + 1) + ' 未対応の Pod 依存定義です'); continue; }
      const requirements = [...dep[3].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
      if (pod.dependencies.has(dep[2])) errors.push(file + ' 重複した Pod 依存 ' + dep[2]);
      pod.dependencies.set(dep[2], requirements);
    }
  }
  if (!pod.name || !pod.version) errors.push(file + ' Pod 名またはバージョンがありません');
  pod.modules = [pod.module_name ?? pod.name?.replace(/[^A-Za-z0-9_]/g, '_')];
  return pod;
}

export function validateNativeDependencies(files, { installed = false } = {}) {
  const errors = [];
  let manifest, lock, packageJson;
  try {
    manifest = JSON.parse(files.get(manifestPath));
    lock = JSON.parse(files.get('package-lock.json')).packages;
    packageJson = JSON.parse(files.get('package.json'));
    if (manifest.schema !== 1 || !lock) throw new Error('unsupported schema');
  } catch (error) { return ['依存関係の定義を読み込めません: ' + error.message]; }
  const providers = new Map(), modules = new Map(), locals = new Map();
  function register(pod) {
    if (!pod.name) return;
    if (providers.has(pod.name)) errors.push('重複した Pod 名 ' + pod.name);
    providers.set(pod.name, pod);
    for (const name of pod.modules) {
      if (modules.has(name)) errors.push('重複した Swift モジュール ' + name);
      modules.set(name, pod);
    }
  }
  for (const entry of manifest.cocoapods) {
    const file = 'native-podspecs/' + entry.file;
    const raw = files.get(file);
    if (!raw || sha256(raw) !== entry.sha256) { errors.push(file + ' 公式定義のチェックサムが不一致です'); continue; }
    let spec;
    try { spec = JSON.parse(raw); } catch { errors.push(file + ' JSON が不正です'); continue; }
    if (spec.name !== entry.name || spec.version !== entry.version) errors.push(file + ' Pod 名または版が不一致です');
    const frameworks = [spec.vendored_frameworks ?? []].flat(Infinity)
      .filter((value) => typeof value === 'string' && /\.(xcframework|framework)$/.test(value))
      .map((value) => path.posix.basename(value).replace(/\.(xcframework|framework)$/, ''));
    const expected = spec.module_name ? [spec.module_name] : frameworks.length ? frameworks : [spec.name.replace(/[^A-Za-z0-9_]/g, '_')];
    if (JSON.stringify([...expected].sort()) !== JSON.stringify([...entry.modules].sort())) {
      errors.push(file + ' Swift モジュール名が公式 Pod 定義と一致しません');
    }
    register({ name: spec.name, version: spec.version, modules: entry.modules, dependencies: new Map(Object.entries(spec.dependencies ?? {})) });
  }
  for (const entry of manifest.npmPods) {
    const locked = lock['node_modules/' + entry.package]?.version;
    if (locked !== entry.version) errors.push(entry.package + ' のロック版と登録版が不一致です');
    const expoRequirement = lock['node_modules/expo']?.dependencies?.[entry.package];
    if (expoRequirement?.startsWith('~') && !satisfies(locked ?? '', '~> ' + expoRequirement.slice(1))) {
      errors.push(entry.package + ' が Expo の要求版を満たしていません');
    }
    if (installed) {
      try {
        const pkg = JSON.parse(files.get('node_modules/' + entry.package + '/package.json'));
        const spec = files.get('node_modules/' + entry.package + '/' + entry.podspec);
        const nameMatches = spec && new RegExp('^\\s*s\\.name\\s*=\\s*[\\x27"]' + entry.name + '[\\x27"]', 'm').test(spec);
        const explicitModule = spec && /^\s*s\.module_name\s*=\s*['"]([^'"]+)['"]/m.exec(spec)?.[1];
        if (pkg.version !== entry.version || !nameMatches || (explicitModule ?? entry.name) !== entry.module) {
          errors.push(entry.package + ' のインストール済み Pod 定義が不一致です');
        }
      } catch { errors.push(entry.package + ' のインストール済み定義を確認できません'); }
    }
    register({ name: entry.name, version: entry.version, modules: [entry.module], dependencies: new Map() });
  }
  for (const [file, source] of files) {
    if (!file.startsWith('modules/') || !file.endsWith('.podspec')) continue;
    const pod = parseLocalPod(file, source, errors);
    locals.set(file, pod);
    register(pod);
  }
  const registeredLocal = new Set();
  const plugin = files.get('withArchivePods.js') ?? '';
  try {
    const plugins = JSON.parse(files.get('app.json')).expo.plugins;
    if (!plugins.some((entry) => (Array.isArray(entry) ? entry[0] : entry) === './withArchivePods')) {
      errors.push('app.json に withArchivePods の登録がありません');
    }
  } catch { errors.push('app.json の Expo プラグインを確認できません'); }
  for (const match of plugin.matchAll(/\bpod\s+['"]([^'"]+)['"]\s*,\s*:(path|podspec)\s*=>\s*['"]([^'"]+)['"]/g)) {
    const [, name, kind, target] = match;
    const resolved = path.posix.normalize(path.posix.join('ios', target));
    const candidates = [...locals.values()].filter((pod) => kind === 'podspec' ? pod.file === resolved : path.posix.dirname(pod.file) === resolved);
    if (!candidates.some((pod) => pod.name === name)) errors.push('Pod 登録先が不正です ' + name + ' ' + target);
    else registeredLocal.add(name);
  }
  for (const pod of locals.values()) {
    const config = path.posix.join(path.posix.dirname(path.posix.dirname(pod.file)), 'expo-module.config.json');
    if (files.has(config)) {
      try {
        const apple = JSON.parse(files.get(config)).apple;
        if (apple?.modules?.length) registeredLocal.add(pod.name);
      } catch { errors.push(config + ' JSON が不正です'); }
    }
  }
  for (const pod of locals.values()) {
    if (!registeredLocal.has(pod.name)) errors.push(pod.file + ' の Pod 登録が見つかりません');
  }
  for (const pod of providers.values()) {
    for (const [name, requirements] of pod.dependencies) {
      const target = providers.get(name);
      if (!target) { errors.push(pod.name + ' の依存先が未登録です ' + name); continue; }
      if (locals.has(pod.file) && name !== 'ExpoModulesCore' && !requirements.some((r) => /^=\s*\d+(?:\.\d+)*$/.test(r))) {
        errors.push(pod.name + ' の依存版を = で固定してください ' + name);
      }
      for (const requirement of requirements) {
        if (!satisfies(target.version, requirement)) errors.push(pod.name + ' の依存版が不一致です ' + name + ' ' + requirement + ' / ' + target.version);
      }
    }
  }
  const system = new Set(manifest.systemModules);
  for (const [file, source] of files) {
    if (!file.startsWith('modules/') || !file.endsWith('.swift')) continue;
    const owner = [...locals.values()].filter((pod) => file.startsWith(path.posix.dirname(pod.file) + '/'))
      .sort((a, b) => b.file.length - a.file.length)[0];
    if (!owner) { errors.push(file + ' の所属 Pod が不明です'); continue; }
    for (const [index, line] of source.split('\n').entries()) {
      const match = /^\s*(?:@[\w.]+(?:\([^)]*\))?\s+)*import\s+(?:(?:class|struct|enum|protocol|func|var|let|typealias)\s+)?([A-Za-z_]\w*)/.exec(line);
      if (!match) continue;
      const name = match[1];
      if (system.has(name) || owner.modules.includes(name)) continue;
      const provider = modules.get(name);
      const location = file + ':' + (index + 1);
      if (!provider) {
        const pod = providers.get(name);
        errors.push(location + ' Swift モジュールが不明です ' + name + (pod ? '。正式名 ' + pod.modules.join(', ') : ''));
      } else if (!owner.dependencies.has(provider.name)) {
        errors.push(location + ' ' + owner.name + ' に Pod 依存の定義がありません ' + provider.name);
      }
    }
  }
  if (packageJson.dependencies?.expo !== lock['']?.dependencies?.expo) errors.push('Expo の package.json とロック定義が不一致です');
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const rootIndex = args.indexOf('--root');
  const root = rootIndex >= 0 ? args[rootIndex + 1] : projectRoot;
  const installed = args.includes('--installed');
  try {
    if (!root || !existsSync(root)) throw new Error('プロジェクトが見つかりません');
    const errors = validateNativeDependencies(loadProject(root, installed), { installed });
    if (errors.length) {
      for (const error of errors) console.error('[native-check] ' + error);
      process.exitCode = 1;
    } else console.log('[native-check] Swift import / CocoaPods の事前チェックに合格しました');
  } catch (error) {
    console.error('[native-check] ' + error.message);
    process.exitCode = 1;
  }
}
