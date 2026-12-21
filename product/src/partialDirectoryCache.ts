import type { DirectoryListing } from './rootFiles';

type PartialListing = Extract<DirectoryListing, { status: 'complete' }>;
const entries = new Map<string, { listing: PartialListing; at: number }>();
const key = (root: string, path: readonly string[]) => JSON.stringify([root, path]);

// Partial results are display-only, short-lived, and never persisted as complete.
export function rememberPartialDirectory(root: string, path: readonly string[], listing: PartialListing) {
  if (!listing.partial || listing.rootId !== root) return;
  const id = key(root, path);
  entries.delete(id);
  entries.set(id, { listing, at: Date.now() });
  if (entries.size > 32) entries.delete(entries.keys().next().value!);
}

export function readPartialDirectory(root: string, path: readonly string[]) {
  const id = key(root, path);
  const entry = entries.get(id);
  if (!entry || Date.now() - entry.at >= 30_000) { entries.delete(id); return undefined; }
  return entry.listing;
}

export function clearPartialDirectories(root?: string) {
  if (!root) { entries.clear(); return; }
  for (const id of entries.keys()) if ((JSON.parse(id) as [string, string[]])[0] === root) entries.delete(id);
}
