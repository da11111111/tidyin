import type { SQLiteDatabase } from 'expo-sqlite';
import { readSetting, saveSetting } from './database.ts';
import { isReservedTrashPath } from './trashPaths.ts';
import type { readAndIndex } from './libraryRefresh';

type Storage = Pick<SQLiteDatabase, 'getFirstAsync' | 'runAsync'>;
type Refresh = Awaited<ReturnType<typeof readAndIndex>>;
const key = (root: string) => 'libraryDirectory.' + root;

function safePath(path: readonly string[]) {
  return !isReservedTrashPath(path) && path.every(part => part.length && part !== '.' &&
    part !== '..' && !part.includes('/') && !part.includes('\0'));
}

export async function rememberDirectory(db: Storage, listing: Refresh['listing'], path: readonly string[]) {
  if (listing.status !== 'complete' || listing.partial || !listing.rootId || !safePath(path)) return;
  if (!path.length) {
    await db.runAsync('DELETE FROM settings WHERE key = ?', key(listing.rootId));
    return;
  }
  await saveSetting(db, key(listing.rootId), path.join('/'));
}

export async function restoreDirectory(
  db: Storage, root: string | null,
  read: (path: readonly string[], expectedRoot?: string) => Promise<Refresh>,
) {
  // A temporary disconnect can prevent the bookmark from resolving. Never
  // guess the scope from a different saved directory in that case.
  const fallback = root ? undefined : await read([]);
  const scope = root ?? (fallback?.listing.status === 'complete' ? fallback.listing.rootId : null);
  const saved = scope ? await readSetting(db, key(scope)) : undefined;
  const segments = typeof saved === 'string' ? saved.split('/') : [];
  const path = safePath(segments) ? segments : [];
  const next = fallback && !path.length ? fallback : await read(path, scope ?? undefined);
  if (next.listing.status === 'complete' && next.listing.rootId !== scope) {
    throw new Error('Directory scope changed during restoration');
  }
  return { path, next };
}
