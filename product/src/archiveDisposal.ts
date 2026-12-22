import type { SQLiteDatabase } from 'expo-sqlite';

import { importedArchiveCopies, type ArchiveSource } from './archiveRetention';
import { readSetting, saveSetting } from './database';
import { reportDiagnostic, reportException } from './diagnostics';
import { adoptRenumberedIdentity, currentIdentity, sameEntryIdentity } from './fileIdentity.ts';
import type { MoveSelection } from './moveSelection';
import { cancelJournalMove, recordMovePlan } from './operationJournal';
import { createFolder, moveExclusive, observeFile, readDirectory, trashUptimeMs } from './rootFiles';
import { runFileMove } from './runFileMove';
import { isReservedTrashPath } from './trashPaths';

type IndexedArchive = { id: string; source: ArchiveSource; selection: MoveSelection };

export async function newTrashOperationID(db: SQLiteDatabase) {
  const row = await db.getFirstAsync<{ id: string }>('SELECT lower(hex(randomblob(16))) AS id;');
  if (!row) throw new Error('Archive operation identifier unavailable');
  return row.id;
}

export async function activeImportedArchives(db: SQLiteDatabase, rootId: string, sources: readonly ArchiveSource[]) {
  const results: IndexedArchive[] = [];
  for (const source of sources) {
    const matches = await db.getAllAsync<{ destination: string; fingerprint: string; id: string }>(
      `SELECT item.relative_path AS destination, op.expected_fingerprint AS fingerprint, item.id
       FROM operation_items AS op JOIN operations AS job ON job.id = op.operation_id
       JOIN items AS item ON item.root_id = job.root_id AND item.provider_id = op.expected_fingerprint
       WHERE job.root_id = ? AND job.kind = 'import' AND op.state = 'committed'
         AND op.verified = 1 AND item.relative_path = ? AND op.expected_fingerprint = ?
         AND item.state = 'active' AND item.kind = 'archive' AND item.provider_id = op.expected_fingerprint;`,
      rootId, source.path, source.fingerprint,
    );
    if (!matches.length || !importedArchiveCopies([source], matches).length) continue;
    const evidence = await observeFile(rootId, source.path);
    if (evidence.state !== 'present' || evidence.fingerprint !== source.fingerprint) continue;
    const path = source.path.split('/');
    const name = path.pop();
    if (name) results.push({ id: matches[0].id, source, selection: { rootId, path, name, expectedIdentity: source.fingerprint } });
  }
  return results;
}

function trashKey(rootId: string) { return 'archiveTrash:' + rootId; }

async function ownedFolder(db: SQLiteDatabase, rootId: string) {
  const value = await readSetting(db, trashKey(rootId));
  if (typeof value !== 'string') return null;
  const [name, identity] = value.split('|');
  if (!/^\.tidyin-trash-[a-f0-9]{32}$/.test(name) || !identity?.startsWith('folder:')) return null;
  // The provider may give the same folder a new number on a later connection.
  const current = await currentIdentity(identity, () => observeFile(rootId, name));
  if (current !== identity) await saveSetting(db, trashKey(rootId), name + '|' + current);
  return { name, identity: current };
}

export async function verifiedTrashOwner(db: SQLiteDatabase, rootId: string, locator: string) {
  const folder = await ownedFolder(db, rootId);
  if (!folder || locator.split('/').length !== 2 || !locator.startsWith(folder.name + '/')) return null;
  const evidence = await observeFile(rootId, folder.name);
  return evidence.state === 'present' && evidence.fingerprint === folder.identity ? folder.identity : null;
}

export async function readPublicDirectory(db: SQLiteDatabase, path: readonly string[], request?: string) {
  if (isReservedTrashPath(path)) return { status: 'unavailable' as const };
  const listing = await readDirectory(path, request);
  if (listing.status !== 'complete' || path.length) return listing;
  const folder = await ownedFolder(db, listing.rootId);
  return { ...listing, entries: listing.entries.filter((entry) =>
    !isReservedTrashPath([entry.name]) && (!folder || entry.name !== folder.name)) };
}

export async function retireArchives(db: SQLiteDatabase, rootId: string, sources: readonly ArchiveSource[]) {
  const copies = await activeImportedArchives(db, rootId, sources);
  if (!copies.length || copies.length !== sources.length) return 'blocked' as const;
  return moveToOwnedTrash(db, rootId, copies, 'archive_retire');
}

export async function moveToOwnedTrash(
  db: SQLiteDatabase, rootId: string, copies: readonly IndexedArchive[], kind: 'archive_retire' | 'trash',
): Promise<'committed' | 'partial' | 'blocked' | 'pending'> {
  if (!copies.length) return 'blocked';
  const reservedSource = copies.some(({ source }) => isReservedTrashPath(source.path.split('/')));
  if (reservedSource) return 'blocked';
  let folder = await ownedFolder(db, rootId);
  if (folder) {
    const current = await observeFile(rootId, folder.name);
    if (current.state !== 'present' || current.fingerprint !== folder.identity) { reportDiagnostic('trash', 'trashFolderChanged'); return 'blocked'; }
  } else {
    const name = '.tidyin-trash-' + await newTrashOperationID(db);
    try { await createFolder(rootId, name); }
    catch (error) { reportException('trash', 'createFolder', error); return 'blocked'; }
    const current = await observeFile(rootId, name);
    if (current.state !== 'present' || !current.fingerprint?.startsWith('folder:')) { reportDiagnostic('trash', 'trashFolderUnusable'); return 'blocked'; }
    folder = { name, identity: current.fingerprint };
    await saveSetting(db, trashKey(rootId), name + '|' + current.fingerprint);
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
    const outcome = await runFileMove(db, { operation, item: item.id }, { observeFile, moveExclusive, trashUptimeMs });
    if (outcome === 'committed') committed++;
    else if (outcome === 'blocked') blocked++;
    else {
      for (const unused of items.slice(index + 1)) await cancelJournalMove(db, { operation, item: unused.id }, 'planned');
      return 'pending';
    }
  }
  return blocked ? (committed ? 'partial' : 'blocked') : 'committed';
}
