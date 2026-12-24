import { Alert } from 'react-native';

import { directoryBackgroundRefresh } from './directoryBackgroundRefresh';
import type { FileActionContext } from './fileActionContext';
import { createIndexedFolder, moveIndexedFiles } from './libraryIndex';
import { selectionPath, type MoveSelection } from './moveSelection';
import type { ScannedEntry } from './scanPlan';
import type { LibraryMatch } from './searchLibrary';
import type { RunOperation } from './useFileOperation';

type ChangeContext = Pick<FileActionContext, 'db' | 'text' | 'path' | 'listing' | 'indexed' | 'inFlight' | 'selection'
  | 'setSelected' | 'setNotice' | 'succeed'>;

/** Moving, renaming, making a folder, and choosing what to act on. */
export function useEntryChangeActions(context: ChangeContext, runOperation: RunOperation) {
  const { db, text, path, listing, indexed, inFlight, selection, setSelected, setNotice, succeed } = context;

  function runChange(entries: readonly MoveSelection[], nextName?: string, target: readonly string[] = path) {
    if (!entries.length) return;
    const destination = nextName !== undefined && entries.length === 1 ? entries[0].path : target;
    const paths = entries.map(selectionPath);
    void runOperation({
      kind: nextName === undefined ? 'Move' : 'Rename',
      rootId: entries[0].rootId, folders: [...entries.map((entry) => entry.path), destination],
      // Moved entries all leave the screen at once, as deleted ones do. A renamed one stays.
      ...(nextName === undefined ? { leaving: paths } : { renaming: { path: paths[0], name: nextName } }),
      perform: async () => {
        const result = await moveIndexedFiles(db, entries, destination, nextName);
        if (result.pending) return 'pending';
        if (!result.committed) return 'blocked';
        if (result.blocked) setNotice(text.skippedMove + ' ' + result.blocked);
        // A renamed entry shows its new name; only a move needs saying.
        if (nextName === undefined && !result.blocked) succeed();
        return 'committed';
      },
    });
  }

  function toggleSelection(item: ScannedEntry | LibraryMatch) {
    const entry = selection(item);
    if (!entry) return;
    directoryBackgroundRefresh.cancel();
    const relative = selectionPath(entry);
    setSelected((current) => {
      const list = current ?? [];
      return list.some((candidate) => selectionPath(candidate) === relative)
        ? list.filter((candidate) => selectionPath(candidate) !== relative)
        : [...list, entry];
    });
  }

  function requestFolder() {
    if (listing.status !== 'complete' || !indexed) return;
    const { rootId } = listing;
    Alert.prompt(text.createFolder, undefined, [
      { text: text.cancel, style: 'cancel' },
      { text: text.createFolder, onPress: (value) => {
        if (value) void runOperation({ kind: 'Folder', rootId, folders: [path], perform: async () => {
          const result = await createIndexedFolder(db, rootId, path, value);
          if (result === 'committed') succeed();
          return result;
        } });
      } },
    ], 'plain-text');
  }

  function requestRename(item: ScannedEntry | LibraryMatch) {
    const source = selection(item);
    if (!source || inFlight.current) return;
    Alert.prompt(text.rename, undefined, [
      { text: text.cancel, style: 'cancel' },
      { text: text.rename, onPress: (value) => { if (value) runChange([source], value); } },
    ], 'plain-text', item.name);
  }

  return { runChange, toggleSelection, requestFolder, requestRename };
}
