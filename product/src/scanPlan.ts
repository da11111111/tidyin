import { sameEntryIdentity } from './fileIdentity.ts';

export type FileKind = 'folder' | 'photo' | 'video' | 'archive' | 'other';

export type ScannedEntry = {
  name: string;
  // Presentation only. Filesystem operations always use name.
  displayName?: string | null;
  kind: FileKind;
  // Supply this only when the adapter can attest the identity is stable within the selected root.
  stableIdentity: string | null;
  modifiedAt?: number | null;
  sizeBytes?: number | null;
  /** Folders only: the files below them, from the index. `sizeBytes` stays the entry's own size. */
  folderSizeBytes?: number;
  addedAt?: number | null;
};

export type PreviousEntry = ScannedEntry & {
  id: string;
  state: 'active' | 'inaccessible' | 'missing_pending';
};

type ScanPlan =
  | { status: 'incomplete'; reason: 'provider' | 'invalid_listing' | 'directory_rename' }
  | {
      status: 'complete';
      unchanged: { id: string; entry: ScannedEntry }[];
      discovered: ScannedEntry[];
      missing: string[];
    };

function isChildName(name: string): boolean {
  return name !== '' && name !== '.' && name !== '..'
    && !name.includes('/') && !name.includes('\0');
}

function identityCounts(entries: readonly ScannedEntry[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { stableIdentity } of entries) {
    if (stableIdentity !== null) {
      counts.set(stableIdentity, (counts.get(stableIdentity) ?? 0) + 1);
    }
  }
  return counts;
}

/** Compare a single directory after a complete, authorized provider listing.
 * Physical files and metadata in other directories are outside the scope of this plan.
 */
export function planDirectoryScan(
  previous: readonly PreviousEntry[],
  listed: readonly ScannedEntry[],
  fullyListed: boolean,
): ScanPlan {
  if (!fullyListed) return { status: 'incomplete', reason: 'provider' };
  if (listed.some(({ name }) => !isChildName(name))
      || new Set(listed.map(({ name }) => name)).size !== listed.length) {
    return { status: 'incomplete', reason: 'invalid_listing' };
  }

  const oldCounts = identityCounts(previous);
  const newCounts = identityCounts(listed);
  const known = new Map<string, PreviousEntry>();
  for (const old of previous) {
    if (old.stableIdentity !== null && oldCounts.get(old.stableIdentity) === 1) {
      known.set(old.stableIdentity, old);
    }
  }

  const unchanged: { id: string; entry: ScannedEntry }[] = [];
  const discovered: ScannedEntry[] = [];
  const matched = new Set<string>();
  // The same name with only a renumbered file keeps its row, favorites and
  // saved identity. Prefer a live row over an older one with the same name.
  const sameName = new Map<ScannedEntry, PreviousEntry>();
  const reserved = new Set<string>();
  const byName = new Map<string, PreviousEntry[]>();
  for (const old of [...previous].sort((a, b) => Number(a.state !== 'active') - Number(b.state !== 'active'))) {
    const group = byName.get(old.name);
    if (group) group.push(old); else byName.set(old.name, [old]);
  }
  for (const entry of listed) {
    if (entry.stableIdentity === null) continue;
    const old = byName.get(entry.name)?.find((candidate) => candidate.kind === entry.kind
      && sameEntryIdentity(candidate.stableIdentity, entry.stableIdentity));
    if (old) { sameName.set(entry, old); reserved.add(old.id); }
  }
  for (const entry of listed) {
    const identity = entry.stableIdentity;
    const moved = identity !== null && newCounts.get(identity) === 1 ? known.get(identity) : undefined;
    const prior = sameName.get(entry) ?? (moved && !reserved.has(moved.id) ? moved : undefined);
    // Child paths must move together on folder rename. Defer the complete plan.
    if (prior?.kind === 'folder' && entry.kind === 'folder' && prior.name !== entry.name) {
      return { status: 'incomplete', reason: 'directory_rename' };
    }
    if (prior && prior.kind === entry.kind) {
      unchanged.push({ id: prior.id, entry });
      matched.add(prior.id);
    } else {
      discovered.push(entry);
    }
  }

  return {
    status: 'complete',
    unchanged,
    discovered,
    missing: previous.filter(({ id, state }) => state !== 'missing_pending' && !matched.has(id))
      .map(({ id }) => id),
  };
}
