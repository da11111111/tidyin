import type { SQLiteDatabase } from 'expo-sqlite';

import { invalidateDirectorySnapshots, readDirectorySnapshot } from './directorySnapshot';
import { readDirectory, validateDirectory, type DirectoryListing } from './rootFiles';

// Share only in-flight requests. Completed provider results are not cached here.
const pending = new Map<string, { promise: Promise<DirectoryListing>; consumers: Set<AbortSignal> }>();
let running = 0;
const waiting: (() => void)[] = [];

async function limited<T>(work: () => Promise<T>, needed: () => boolean): Promise<T> {
  if (running >= 2) await new Promise<void>((resolve) => waiting.push(resolve));
  else running++;
  try {
    if (!needed()) throw new Error('Preview request cancelled');
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

export function readPreviewDirectory(
  db: SQLiteDatabase, root: string, path: readonly string[], signal: AbortSignal,
): Promise<DirectoryListing> {
  const key = JSON.stringify([root, path]);
  const existing = pending.get(key);
  if (existing) { existing.consumers.add(signal); return existing.promise; }
  const consumers = new Set([signal]);
  const request = limited(async () => {
    const snapshot = await readDirectorySnapshot(db, root, path);
    if (snapshot) {
      if (await validateDirectory(root, path, snapshot.identity)) return snapshot.listing;
      await invalidateDirectorySnapshots(db, root, path);
    }
    const listing = await readDirectory(path);
    return listing.status === 'complete' && listing.rootId !== root ? { status: 'needs_access' as const } : listing;
  }, () => [...consumers].some((consumer) => !consumer.aborted));
  pending.set(key, { promise: request, consumers });
  void request.finally(() => { if (pending.get(key)?.promise === request) pending.delete(key); }).catch(() => {});
  return request;
}
