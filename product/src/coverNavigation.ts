import type { VerifiedCoverFolder } from './coverOwnerIndex';
import type { DirectoryListing } from './rootFiles';

type Listener = (rootId: string, replacements: readonly VerifiedCoverFolder[]) => void;
const listeners = new Set<Listener>();

export function subscribeCoverReplacements(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function publishCoverReplacements(rootId: string, replacements: readonly VerifiedCoverFolder[]) {
  if (replacements.length) for (const listener of listeners) listener(rootId, replacements);
}

export function reconcileCoverVisit<T extends { listing: DirectoryListing; indexed: boolean }>(
  visit: T, rootId: string, path: readonly string[], replacements: readonly VerifiedCoverFolder[],
): T | undefined {
  if (visit.listing.status !== 'complete' || visit.listing.rootId !== rootId) return visit;
  const address = path.join('/');
  if (replacements.some((folder) => address === folder.path || address.startsWith(folder.path + '/'))) return undefined;
  const children = replacements.filter((folder) => folder.path === [...path, folder.name].join('/'));
  if (!children.length) return visit;
  const entries = visit.listing.entries.map((entry) => {
    const replacement = children.find(({ name }) => name === entry.name);
    if (!replacement || (entry.kind === 'folder' && entry.stableIdentity === replacement.identity)) return entry;
    return { name: entry.name, kind: 'folder' as const, stableIdentity: replacement.identity };
  });
  return { ...visit, indexed: false, listing: { ...visit.listing, entries } };
}
