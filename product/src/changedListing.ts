import type { DirectoryListing } from './rootFiles';
import type { ScannedEntry } from './scanPlan';

type Complete = Extract<DirectoryListing, { status: 'complete' }>;
/** A listing that describes only the names it was not told about; `kept` are the
 * known names that are still there. */
export type ChangedListing = DirectoryListing & { kept?: readonly string[] };

/** A saved row, in the shape the provider would have answered with. */
function asListed({ addedAt, ...entry }: ScannedEntry): ScannedEntry {
  return Object.fromEntries(Object.entries(entry)
    .filter(([key, value]) => value !== null || key === 'stableIdentity')) as ScannedEntry;
}

/** Read a folder by asking only about what is new in it. Entries are matched by
 * name alone, so one replaced under the same name keeps its saved details.
 * Anything unexpected reads the whole folder instead. */
export async function readChangedListing({ snapshot, readChanges, readAll, visible }: {
  snapshot: () => Promise<Complete | null>;
  /** Resolves to undefined where the app cannot do this. */
  readChanges: (known: readonly string[]) => Promise<ChangedListing | undefined>;
  readAll: () => Promise<DirectoryListing>;
  /** Drops what a listing never shows. */
  visible: (listing: Complete) => Promise<Complete>;
}): Promise<DirectoryListing> {
  const saved = await snapshot();
  if (!saved) return readAll();
  // A row without an identity cannot be acted on, so it is asked about again.
  const known = saved.entries.filter((entry) => entry.stableIdentity);
  const changed = await readChanges(known.map((entry) => entry.name));
  if (changed?.status !== 'complete' || changed.partial || changed.rootId !== saved.rootId || !changed.kept) return readAll();
  const { kept, ...listing } = changed;
  const still = new Set(kept);
  return visible({ ...listing,
    entries: [...known.filter((entry) => still.has(entry.name)).map(asListed), ...listing.entries] });
}
