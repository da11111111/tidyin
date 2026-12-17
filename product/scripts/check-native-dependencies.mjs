import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadProject, projectRoot } from './native-project-files.mjs';
import { validateNativeDependencies } from './native-validation.mjs';
export { loadProject } from './native-project-files.mjs';
export { satisfies } from './native-versions.mjs';
export { validateNativeDependencies } from './native-validation.mjs';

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
