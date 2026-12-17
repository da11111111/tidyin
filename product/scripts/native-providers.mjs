import { createHash } from 'node:crypto';
import path from 'node:path';
import { parseLocalPod } from './native-podspec.mjs';
import { satisfies } from './native-versions.mjs';

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

export function loadProviders(files, manifest, lock, installed, errors) {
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
    const dependencies = new Map(Object.entries(spec.dependencies ?? {}).map(([name, requirements]) =>
      [name, Array.isArray(requirements) ? requirements : [requirements]]));
    register({ name: spec.name, version: spec.version, modules: entry.modules, dependencies });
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
  return { providers, modules, locals };
}

export function validateProviderVersions(providers, locals, errors) {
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
 }
