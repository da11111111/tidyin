import type { SQLiteDatabase } from 'expo-sqlite';

import { readDirectorySnapshot } from './directorySnapshot';
import { holdsDirectoryContents, previewCacheGeneration } from './previewCache';
import type { DirectoryListing } from './rootFiles';

// Share only in-flight requests. Completed provider results are not cached here.
const pending = new Map<string, { promise: Promise<DirectoryListing>; consumers: Set<AbortSignal> }>();
const completed = new Map<string, DirectoryListing>();
holdsDirectoryContents((root, path) => {
  const key = JSON.stringify([previewCacheGeneration(), root, path]);
  // Saying so for a read still running moves to a new generation, so its answer is not kept.
  return completed.delete(key) || pending.has(key);
});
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
  const generation = previewCacheGeneration();
  const key = JSON.stringify([generation, root, path]);
  const cached = completed.get(key);
  if (cached) { completed.delete(key); completed.set(key, cached); return Promise.resolve(cached); }
  const existing = pending.get(key);
  if (existing) { existing.consumers.add(signal); return existing.promise; }
  const consumers = new Set([signal]);
  const request = limited(async () => {
    const snapshot = await readDirectorySnapshot(db, root, path);
    // Folder selection indexes descendants. Rendering a cover must never
    // enumerate the provider again when its snapshot is unavailable.
    if (!snapshot) return { status: 'incomplete' as const };
    const listing = snapshot.listing;
    if (listing.status === 'complete' && listing.rootId !== root) return { status: 'needs_access' as const };
    if (listing.status === 'complete' && !listing.partial && generation === previewCacheGeneration()) {
      completed.set(key, listing);
      if (completed.size > 128) completed.delete(completed.keys().next().value!);
    }
    return listing;
  }, () => [...consumers].some((consumer) => !consumer.aborted));
  pending.set(key, { promise: request, consumers });
  void request.finally(() => { if (pending.get(key)?.promise === request) pending.delete(key); }).catch(() => {});
  return request;
}
