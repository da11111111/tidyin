import type { SQLiteDatabase } from 'expo-sqlite';

import { readSetting, saveSetting } from './database';
import { reportDiagnostic, reportException } from './diagnostics';
import { adoptRenumberedIdentity, currentIdentity, identityDifference, sameEntryIdentity } from './fileIdentity.ts';
import type { MoveSelection } from './moveSelection';
import { cancelJournalMove, recordMovePlan } from './operationJournal';
import { appTrashAvailable, createFolder, keepsNoTrash, moveExclusive, observeFile, readDirectory, trashUptimeMs, type DirectoryListing } from './rootFiles';
import { runFileMove } from './runFileMove';
import { takeChangeTurn } from './fileTurns';
import { appTrashPrefix, isReservedTrashPath, trashFolderName } from './trashPaths.ts';

export type ArchiveSource = { path: string; fingerprint: string };
type IndexedArchive = { id: string; source: ArchiveSource; selection: MoveSelection };

export async function newTrashOperationID(db: SQLiteDatabase) {
  const row = await db.getFirstAsync<{ id: string }>('SELECT lower(hex(randomblob(16))) AS id;');
  if (!row) throw new Error('Archive operation identifier unavailable');
  return row.id;
}

// The app has one trash of its own; folders inside a selected root are kept per root.
function trashKey(rootId: string, inApp: boolean) { return inApp ? 'appTrash' : 'archiveTrash:' + rootId; }

async function ownedFolder(db: SQLiteDatabase, rootId: string, inApp = false) {
  const value = await readSetting(db, trashKey(rootId, inApp));
  if (typeof value !== 'string') return null;
  const [name, identity] = value.split('|');
  if (!trashFolderName.test(name) || name.startsWith(appTrashPrefix) !== inApp || !identity?.startsWith('folder:')) return null;
  // The provider may give the same folder a new number on a later connection.
  const current = await currentIdentity(identity, () => observeFile(rootId, name));
  if (current !== identity) await saveSetting(db, trashKey(rootId, inApp), name + '|' + current);
  return { name, identity: current };
}

export async function verifiedTrashOwner(db: SQLiteDatabase, rootId: string, locator: string) {
  const folder = await ownedFolder(db, rootId, locator.startsWith(appTrashPrefix));
  if (!folder || locator.split('/').length !== 2 || !locator.startsWith(folder.name + '/')) return null;
  const evidence = await observeFile(rootId, folder.name);
  return evidence.state === 'present' && evidence.fingerprint === folder.identity ? folder.identity : null;
}

export async function readPublicDirectory(db: SQLiteDatabase, path: readonly string[], request?: string) {
  if (isReservedTrashPath(path)) return { status: 'unavailable' as const };
  const listing = await readDirectory(path, request);
  return listing.status === 'complete' ? publicListing(db, listing, path) : listing;
}

/** Without the app's own trash folders, which only the top level holds. */
export async function publicListing<T extends Extract<DirectoryListing, { status: 'complete' }>>(
  db: SQLiteDatabase, listing: T, path: readonly string[],
): Promise<T> {
  if (path.length) return listing;
  const folder = await ownedFolder(db, listing.rootId);
  return { ...listing, entries: listing.entries.filter((entry) =>
    !isReservedTrashPath([entry.name]) && (!folder || entry.name !== folder.name)) };
}

export async function moveToOwnedTrash(
  db: SQLiteDatabase, rootId: string, copies: readonly IndexedArchive[], kind: 'archive_retire' | 'trash',
  permanent = false,
): Promise<'committed' | 'partial' | 'blocked' | 'pending'> {
  if (!copies.length) return 'blocked';
  const reservedSource = copies.some(({ source }) => isReservedTrashPath(source.path.split('/')));
  if (reservedSource) return 'blocked';
  // What is kept goes to the app's own trash. What is removed at once, or sits on a share,
  // stays on its own volume, as does anything on another drive.
  const inApp = !permanent && appTrashAvailable() && !await keepsNoTrash(rootId);
  let folder = await ownedFolder(db, rootId, inApp);
  if (folder) {
    const current = await observeFile(rootId, folder.name);
    // A folder that is gone holds nothing to protect, and keeping it would block every delete.
    if (current.state === 'absent') { reportDiagnostic('trash', 'trashFolderMissing'); folder = null; }
    else if (current.state !== 'present' || current.fingerprint !== folder.identity) {
      reportDiagnostic('trash', current.state === 'present' && current.fingerprint
        ? identityDifference(folder.identity, current.fingerprint) : 'trashFolderUnreadable');
      return 'blocked';
    }
  }
  if (!folder) {
    const name = (inApp ? appTrashPrefix : '.tidyin-trash-') + await newTrashOperationID(db);
    try { await createFolder(rootId, name); }
    catch (error) { reportException('trash', 'createFolder', error); return 'blocked'; }
    const current = await observeFile(rootId, name);
    if (current.state !== 'present' || !current.fingerprint?.startsWith('folder:')) { reportDiagnostic('trash', 'trashFolderUnusable'); return 'blocked'; }
    folder = { name, identity: current.fingerprint };
    await saveSetting(db, trashKey(rootId, inApp), name + '|' + current.fingerprint);
  }
  const owned = folder;
  const operation = await newTrashOperationID(db);
  const items = await Promise.all(copies.map(async ({ id, source, selection }) => {
    const task = await newTrashOperationID(db);
    const fingerprint = await adoptRenumberedIdentity(db, rootId, source.path, source.fingerprint,
      () => observeFile(rootId, source.path));
    return {
      id: task, itemId: id, source: source.path,
      destination: `${owned.name}/${task}-${selection.name}`, fingerprint,
    };
  }));
  await recordMovePlan(db, { id: operation, rootId, items, now: Date.now(), kind });
  let committed = 0;
  let blocked = 0;
  for (const [index, item] of items.entries()) {
    const evidence = await observeFile(rootId, owned.name);
    if (evidence.state !== 'present' || !sameEntryIdentity(owned.identity, evidence.fingerprint ?? null)) {
      for (const unused of items.slice(index)) await cancelJournalMove(db, { operation, item: unused.id }, 'planned');
      reportDiagnostic('trash', 'trashFolderChangedMidway');
      return committed ? 'partial' : 'blocked';
    }
    const outcome = await takeChangeTurn(db, () =>
      runFileMove(db, { operation, item: item.id }, { observeFile, moveExclusive, trashUptimeMs }));
    if (outcome === 'committed') committed++;
    else if (outcome === 'blocked') blocked++;
    else {
      for (const unused of items.slice(index + 1)) await cancelJournalMove(db, { operation, item: unused.id }, 'planned');
      return 'pending';
    }
  }
  return blocked ? (committed ? 'partial' : 'blocked') : 'committed';
}
