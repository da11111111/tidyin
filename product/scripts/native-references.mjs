import path from 'node:path';

export function validatePodRegistration(files, locals, errors) {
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
}

export function validateSwiftImports(files, manifest, modules, providers, locals, errors) {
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
}
