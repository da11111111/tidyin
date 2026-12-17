export function parseLocalPod(file, source, errors) {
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
