import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));

function listFiles(directory, base = directory, result = []) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) listFiles(absolute, base, result);
    else if (entry.isFile()) result.push(path.relative(base, absolute));
  }
  return result.sort();
}

function safePaths(source, destination) {
  const absoluteSource = path.resolve(source);
  const absoluteDestination = path.resolve(destination);
  const relative = path.relative(absoluteSource, absoluteDestination);
  if (!relative || (!relative.startsWith('..') && !path.isAbsolute(relative))) {
    throw new Error('同期先を仕様正本の配下には指定できません');
  }
  if (!statSync(absoluteSource).isDirectory()) throw new Error('仕様正本がディレクトリではありません');
  return { absoluteSource, absoluteDestination };
}

export function compareSpecMirror(source, destination) {
  const paths = safePaths(source, destination);
  const errors = [];
  const sourceFiles = listFiles(paths.absoluteSource);
  const destinationFiles = existsSync(paths.absoluteDestination) ? listFiles(paths.absoluteDestination) : [];
  const sourceSet = new Set(sourceFiles);
  const destinationSet = new Set(destinationFiles);
  for (const relative of sourceFiles) {
    const destinationFile = path.join(paths.absoluteDestination, relative);
    if (!destinationSet.has(relative)) {
      errors.push(`ミラーにありません: ${relative}`);
    } else if (!readFileSync(path.join(paths.absoluteSource, relative)).equals(readFileSync(destinationFile))) {
      errors.push(`内容が正本と異なります: ${relative}`);
    }
  }
  for (const relative of destinationFiles) if (!sourceSet.has(relative)) errors.push(`正本にないミラーファイルです: ${relative}`);
  return { checkedFiles: sourceFiles.length, errors };
}

export function syncSpecMirror(source, destination, checkOnly = false, overwriteConflicts = false) {
  const paths = safePaths(source, destination);
  if (checkOnly) return compareSpecMirror(paths.absoluteSource, paths.absoluteDestination);
  const files = listFiles(paths.absoluteSource);
  for (const relative of files) {
    const destinationFile = path.join(paths.absoluteDestination, relative);
    if (existsSync(destinationFile) && !overwriteConflicts
      && !readFileSync(path.join(paths.absoluteSource, relative)).equals(readFileSync(destinationFile))) continue;
    mkdirSync(path.dirname(destinationFile), { recursive: true });
    copyFileSync(path.join(paths.absoluteSource, relative), destinationFile);
  }
  return compareSpecMirror(paths.absoluteSource, paths.absoluteDestination);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check');
  const overwriteConflicts = args.includes('--overwrite-conflicts');
  const destinationIndex = args.indexOf('--destination');
  const destination = destinationIndex >= 0 ? args[destinationIndex + 1] : process.env.TIDYIN_SPEC_MIRROR;
  if (!destination) {
    console.error('使い方: node scripts/sync-spec-mirror.mjs --destination <path> [--check]');
    process.exitCode = 2;
  } else {
    const result = syncSpecMirror(path.join(repositoryRoot, 'spec'), destination, checkOnly, overwriteConflicts);
    for (const error of result.errors) console.error(`[spec-mirror] ${error}`);
    if (result.errors.length) {
      console.error(`[spec-mirror] 不一致 ${result.errors.length} 件`);
      process.exitCode = 1;
    } else {
      console.log(`[spec-mirror] ${checkOnly ? '一致' : '同期完了'} ${result.checkedFiles} ファイル`);
    }
  }
}
