import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('a share is read only when the server says so, and a build that cannot ask stays read only', async () => {
  const bridge = await read('src/rootFiles.ts');
  assert.match(bridge, /return isSharedRoot\(rootId\) && !\(rootFiles\?\.isWritableShare\?\.\(rootId\) \?\? false\);/);
  assert.match(await read('app/index.tsx'), /const readOnly = listing\.status === 'complete' && isReadOnlyShare\(listing\.rootId\);/);
});

test('the server is asked for the rights to add and to delete before changes are offered', async () => {
  const native = await read('modules/tidyin-files/ios/SmbChanges.swift');
  assert.match(native, /access & 0x0000_0002 != 0 && access & 0x0000_0004 != 0 && access & \(0x0001_0000 \| 0x0000_0040\) != 0/);
  const link = await read('modules/tidyin-files/ios/SmbLink.swift');
  assert.equal(link.match(/connectShare\(wanted\.share\)\.maximalAccess/g).length, 2);
});

test('a change to a share replaces nothing and removes only what is known', async () => {
  const native = await read('modules/tidyin-files/ios/SmbChanges.swift');
  assert.match(native, /if !caseOnly, try entry\(record, path: destination, link: archive\) != nil/);
  // The library removes a folder with everything in it, so it is looked at again first.
  assert.match(native, /allSatisfy\(\{ Self\.isJunk\(\$0\.name\) \}\)[\s\S]{0,400}deleteDirectory/);
  const bridge = await read('modules/tidyin-files/ios/TidyinFilesModule.swift');
  for (const call of ['share.move(', 'share.createFolder(', 'share.trashMatches(', 'share.purge(', 'sameShareBytes(', 'removeShareImportedOriginal(']) {
    assert.ok(bridge.includes(call), call);
  }
});
