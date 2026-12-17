import { manifestPath } from './native-project-files.mjs';
import { loadProviders, validateProviderVersions } from './native-providers.mjs';
import { validatePodRegistration, validateSwiftImports } from './native-references.mjs';

export function validateNativeDependencies(files, { installed = false } = {}) {
  const errors = [];
  let manifest, lock, packageJson;
  try {
    manifest = JSON.parse(files.get(manifestPath));
    lock = JSON.parse(files.get('package-lock.json')).packages;
    packageJson = JSON.parse(files.get('package.json'));
    if (manifest.schema !== 1 || !lock) throw new Error('unsupported schema');
  } catch (error) { return ['依存関係の定義を読み込めません: ' + error.message]; }
  const { providers, modules, locals } = loadProviders(files, manifest, lock, installed, errors);
  validatePodRegistration(files, locals, errors);
  validateProviderVersions(providers, locals, errors);
  validateSwiftImports(files, manifest, modules, providers, locals, errors);
  if (packageJson.dependencies?.expo !== lock['']?.dependencies?.expo) errors.push('Expo の package.json とロック定義が不一致です');
  return errors;
}
