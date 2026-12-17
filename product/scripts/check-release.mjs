import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRelease } from './release-gates.mjs';

const root = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
function evidenceExists(value) {
  if (/^https:\/\//.test(value)) {
    try { const url = new URL(value); return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password; }
    catch { return false; }
  }
  if (isAbsolute(value)) return false;
  try {
    const path = realpathSync(resolve(root, value));
    const rel = relative(root, path);
    return rel !== '..' && !rel.startsWith('..' + (process.platform === 'win32' ? '\\' : '/'))
      && !isAbsolute(rel) && existsSync(path) && statSync(path).isFile();
  } catch { return false; }
}
try {
  const record = JSON.parse(readFileSync(resolve(root, 'spec/release-evidence.json'), 'utf8'));
  const issues = checkRelease(record, evidenceExists);
  if (issues.length) {
    console.error('iOS 公開判定は保留です。');
    for (const issue of issues) console.error(issue);
    process.exitCode = 1;
  } else console.log('証拠台帳の必須項目が揃っています。公開判断は別途実施してください。');
} catch (error) {
  console.error('公開判定の読み込みに失敗しました。', error instanceof Error ? error.name : 'unknown');
  process.exitCode = 1;
}
