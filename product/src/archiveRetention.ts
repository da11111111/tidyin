import { archiveLeafName } from './archiveEntries.ts';

export type ArchiveSource = { path: string; fingerprint: string };
type ImportedSource = { destination: string; fingerprint: string };

/** An archive already present in the managed folder may still be the user's only
 * original. Only an exact match to a committed, verified import is a managed copy.
 */
export function importedArchiveCopies<T extends ArchiveSource>(sources: readonly T[], imports: readonly ImportedSource[]) {
  const byDestination = new Map<string, Set<string>>();
  for (const entry of imports) {
    if (!entry.fingerprint) continue;
    const fingerprints = byDestination.get(entry.destination) ?? new Set<string>();
    fingerprints.add(entry.fingerprint);
    byDestination.set(entry.destination, fingerprints);
  }
  const paths = new Set<string>();
  return sources.filter((source) => {
    if (!source.path.split('/').every(archiveLeafName) || paths.has(source.path)
        || !byDestination.get(source.path)?.has(source.fingerprint)) return false;
    paths.add(source.path);
    return true;
  });
}
