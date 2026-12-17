import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkSwift } from '../scripts/swift-preflight.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const contracts = JSON.parse(readFileSync(path.join(root, 'native-podspecs/swift-api-contracts.json'), 'utf8')).contracts;

test('Swift checks catch the CI #20 label and malformed delimiters without flagging comments or strings', () => {
  assert.deepEqual(checkSwift('let x = await Transaction.latest(for: id)', contracts), []);
  assert.match(checkSwift('let x = await Transaction.latest(id)', contracts)[0].message, /Transaction.latest.*for/);
  assert.ok(checkSwift('func broken() { let x = [1, 2)', contracts).length);
  assert.deepEqual(checkSwift('// Transaction.latest(id)\nlet s = #"Transaction.latest(id) ]"#', contracts), []);
});

test('project check rejects broken native bridge, JS syntax and missing assets', () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'tidyin-project-test-'));
  try {
    for (const name of ['app', 'src', 'scripts', 'tests', 'modules', 'native-podspecs', 'locales',
      'app.json', 'app.config.js', 'withArchivePods.js', 'eslint.config.cjs']) {
      cpSync(path.join(root, name), path.join(temp, name), { recursive: true });
    }
    const script = path.join(root, 'scripts/check-project.mjs');
    const check = () => spawnSync(process.execPath, [script, '--root', temp], { encoding: 'utf8' });
    assert.equal(check().status, 0);
    const bridge = path.join(temp, 'src/securityNative.ts');
    writeFileSync(bridge, readFileSync(bridge, 'utf8').replace('startSecurity:', 'missingSecurity:'));
    writeFileSync(path.join(temp, 'src/broken.js'), 'const = ;');
    const config = path.join(temp, 'app.json');
    const app = JSON.parse(readFileSync(config, 'utf8'));
    app.expo.icon = './missing-icon.png';
    writeFileSync(config, JSON.stringify(app));
    const result = check();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /missingSecurity/);
    assert.match(result.stderr, /broken\.js/);
    assert.match(result.stderr, /missing-icon/);
  } finally {
    if (path.dirname(temp) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('tidyin-project-test-')) {
      rmSync(temp, { recursive: true, force: true });
    }
  }
});
