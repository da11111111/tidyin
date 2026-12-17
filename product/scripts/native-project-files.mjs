import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = fileURLToPath(new URL('../', import.meta.url));
export const manifestPath = 'native-podspecs/sources.json';
const read = (root, file) => readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');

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
