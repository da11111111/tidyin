import { archiveLeafName } from './archiveEntries.ts';
import { selectionPath, type MoveSelection } from './moveSelection.ts';
import type { FileKind } from './scanPlan';

export type ZipSelection = MoveSelection & { kind: FileKind };
type SelectedInput = { path: string; expectedIdentity: string; archivePrefix: string[] };

type ZipSelectionPlan =
  | { status: 'ready'; rootId: string; inputs: SelectedInput[] }
  | { status: 'rejected'; reason: 'invalid_selection' | 'conflicting_names' };

export function planZipSelection(items: readonly ZipSelection[], basePath: readonly string[] = []): ZipSelectionPlan {
  if (!items.length) return { status: 'rejected', reason: 'invalid_selection' };
  const rootId = items[0].rootId;
  const unique = new Map<string, ZipSelection>();
  for (const item of items) {
    const path = selectionPath(item);
    const previous = unique.get(path);
    if (!rootId || item.rootId !== rootId || !item.expectedIdentity
        || !basePath.every(archiveLeafName) || !basePath.every((segment, index) => item.path[index] === segment)
        || !archiveLeafName(item.name) || !item.path.every(archiveLeafName)
        || (item.kind !== 'folder' && item.kind !== 'photo' && item.kind !== 'video')
        || (previous && (previous.expectedIdentity !== item.expectedIdentity || previous.kind !== item.kind))) {
      return { status: 'rejected', reason: 'invalid_selection' };
    }
    unique.set(path, item);
  }
  const stripped = [...unique.entries()].filter(([, item]) => (
    !item.path.some((_, index) => unique.get(item.path.slice(0, index + 1).join('/'))?.kind === 'folder')
  ));
  const omitFolder = stripped.length === 1 && stripped[0][1].kind === 'folder';
  const names = new Set<string>();
  const inputs: SelectedInput[] = [];
  for (const [path, item] of stripped) {
    // Preserve paths within the displayed folder for expanded selections.
    const archivePrefix = omitFolder ? [] : [...item.path.slice(basePath.length), item.name];
    const name = archivePrefix.map((segment) => segment.normalize('NFC').toLowerCase()).join('/');
    if (names.has(name)) return { status: 'rejected', reason: 'conflicting_names' };
    names.add(name);
    inputs.push({ path, expectedIdentity: item.expectedIdentity, archivePrefix });
  }
  return { status: 'ready', rootId, inputs };
}
