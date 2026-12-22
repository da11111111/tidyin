import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('the lock form is not drawn while Face ID is being checked, and comes back when it does not pass', async () => {
  const source = await readFile(new URL('../src/security.tsx', import.meta.url), 'utf8');
  const lock = source.slice(source.indexOf('function LockScreen()'));
  assert.match(lock, /const \[checking, setChecking\] = useState\(biometric\);/);
  assert.match(lock, /setChecking\(true\);\s+const result = await run\(\(native\) => native\.unlockBiometric/);
  assert.match(lock, /if \(result !== 'ok'\) setChecking\(false\);/);
  // A lock screen that cannot get ready must still offer the passcode.
  assert.match(lock, /if \(active\) \{ setChecking\(false\); timer = setTimeout/);
  assert.match(lock, /if \(checking\) return <View testID="lock\.checking"/);
});
