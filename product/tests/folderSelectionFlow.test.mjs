import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
function inOrder(source, parts) {
  let from = 0;
  for (const part of parts) {
    const at = source.indexOf(part, from);
    assert.ok(at >= 0, `missing or out of order: ${part}`);
    from = at + part.length;
  }
}

test('settings picks, then reuses or organizes, then hands over to the library', async () => {
  inOrder(await read('../src/useManagedFolderSwitch.ts'), [
    'pickFolder({', 'if (!choice) return;', 'if (!root)', 'openFolder(previous, root', 'reuseSelectedDirectory(db,', 'optimizeSelectedDirectory(db,', 'handoffPartialSelection(', "rootChanged: '1'",
  ]);
});

test('the library picks, then reuses or organizes the picked folder', async () => {
  inOrder(await read('../src/useLibraryNavigation.ts'), [
    'pickFolder({', 'selectionCommitted = true;', 'visits.clear();', 'callbacks.current.startSelection();',
    'openFolder(previousRoot, selectedRoot', 'reuseSelectedDirectory(db,', 'optimizeSelectedDirectory(db,',
  ]);
});
