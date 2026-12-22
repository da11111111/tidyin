import type { DirectoryListing } from './rootFiles';
import { isReservedTrashPath } from './trashPaths.ts';
import { reportDiagnostic, reportException } from './diagnostics.ts';
import { sameEntryIdentity } from './fileIdentity.ts';
import { SelectedFolderIdentityError } from './selectedDirectoryIdentity.ts';

type CompleteListing = Extract<DirectoryListing, { status: 'complete' }>;
type IndexedDirectory = { listing: DirectoryListing; indexed: boolean; recoveryPending: boolean };
/** folder:device:number:birth:birthNs, with the number 0 where the share gives none. */
const unnumbered = (identity: string) => /^folder:\d+:0:/.test(identity);
/** Ends a folder loop that identities alone cannot reveal. */
const maximumDepth = 64;

export type DirectoryPlan = {
  path: readonly string[];
  identity: string | null;
  listing: DirectoryListing;
  cached: boolean;
  revision?: string;
};
export type DirectoryDiscovery = Pick<DirectoryPlan, 'listing' | 'cached' | 'revision'>;
export class SelectedDirectoryDiscoveryError extends Error {
  readonly stage: 'discoverySnapshotError' | 'discoveryRevisionError' | 'discoveryProviderError';
  constructor(stage: SelectedDirectoryDiscoveryError['stage'], cause: unknown) {
    super('Folder discovery failed', { cause });
    this.stage = stage;
  }
}

/** Compare the folders that determine the traversal, regardless of entry order. */
export function sameDiscoveredFolders(left: CompleteListing, right: CompleteListing) {
  const folders = (listing: CompleteListing) => listing.entries.filter(({ kind }) => kind === 'folder')
    .sort((x, y) => x.name.localeCompare(y.name));
  const a = folders(left);
  const b = folders(right);
  return a.length === b.length && a.every((value, index) => value.name === b[index].name
    && sameEntryIdentity(value.stableIdentity, b[index].stableIdentity));
}

/** Index the top level first so it is usable, then each descendant in
 * parent-first order as soon as it has been read. */
export async function optimizeSelection<T extends IndexedDirectory>(
  rootId: string,
  ports: {
    active: () => Promise<boolean>;
    discover: (path: readonly string[], identity: string | null) => Promise<DirectoryDiscovery>;
    validate: (plan: DirectoryPlan) => Promise<boolean>;
    index: (plan: DirectoryPlan) => Promise<T>;
  },
  signal: AbortSignal,
  onRootReady?: (root: T) => void,
  onProgress?: (percent: number) => void,
): Promise<{ root: T; complete: boolean }> {
  const requireActive = async () => {
    if (signal.aborted) throw new Error('Folder optimization cancelled');
    if (!await ports.active() || signal.aborted) throw new Error('Folder optimization scope changed');
  };
  const reported = new Set<string>();
  const reportOnce = (stage: string, error?: unknown) => {
    if (reported.has(stage)) return;
    reported.add(stage);
    if (error === undefined) reportDiagnostic('folderOptimization', stage);
    else reportException('folderOptimization', stage, error);
  };
  // One entry per skipped folder, with the reason only, so the count can be read
  // from the log without recording names.
  const skipped = (stage: string) => reportDiagnostic('folderOptimization', stage);
  const unusable = (plan: DirectoryPlan, result: T) => result.listing.status !== 'complete' ? 'skipUnavailable'
    : result.listing.partial ? 'skipPartialIndex' : result.recoveryPending ? 'skipRecovery'
    : !result.indexed ? 'skipNotIndexed' : 'skipChanged';
  const usable = (plan: DirectoryPlan, result: T) => result.listing.status === 'complete'
    && result.listing.rootId === rootId && !result.listing.partial && result.indexed && !result.recoveryPending
    && plan.listing.status === 'complete' && sameDiscoveredFolders(plan.listing, result.listing);

  await requireActive();
  const discoveredRoot = await ports.discover([], null);
  await requireActive();
  const rootPlan: DirectoryPlan = { ...discoveredRoot, path: [], identity: null };
  const rootListing = rootPlan.listing;
  if (rootListing.status !== 'complete' || rootListing.rootId !== rootId || rootListing.partial) {
    // Preserve the existing partial-listing handling.
    return { root: await ports.index(rootPlan), complete: false };
  }
  if (!await ports.validate(rootPlan)) throw new Error('Folder optimization root changed');
  const root = await ports.index(rootPlan);
  await requireActive();
  if (!usable(rootPlan, root)) { skipped(unusable(rootPlan, root)); return { root, complete: false }; }
  onRootReady?.(root);

  type Folder = { path: string[]; identity: string; share: number; retried?: boolean };
  const queue: Folder[] = [];
  const identities = new Set<string>();
  let complete = true;
  // The folder count is unknown until the end. Each folder holds a share of the
  // whole and splits it with its children, so the estimate never goes back.
  let traversed = 0;
  let shown = -1;
  const advance = (share: number) => {
    traversed += share;
    const percent = Math.min(99, Math.floor(traversed * 100 + 1e-6));
    if (percent <= shown) return;
    shown = percent;
    onProgress?.(percent);
  };
  const enqueue = (listing: CompleteListing, folder: Folder | null) => {
    const children: Folder[] = [];
    for (const entry of listing.entries) {
      if (entry.kind !== 'folder') continue;
      if (!entry.name || entry.name === '.' || entry.name === '..' || /[\/\0]/.test(entry.name)
          || !entry.stableIdentity) { complete = false; skipped('skipNoIdentity'); continue; }
      const path = [...folder?.path ?? [], entry.name];
      if (isReservedTrashPath(path)) continue;
      // An alias or cycle cannot establish a complete path-based tree. Without a file
      // number (a share) equal identities only mean the same creation second.
      if (!unnumbered(entry.stableIdentity)) {
        if (identities.has(entry.stableIdentity)) { complete = false; skipped('skipDuplicate'); continue; }
        identities.add(entry.stableIdentity);
      }
      if (path.length > maximumDepth) { complete = false; skipped('skipDepth'); continue; }
      children.push({ path, identity: entry.stableIdentity, share: 0 });
    }
    const portion = (folder?.share ?? 1) / (children.length + 1);
    for (const child of children) queue.push({ ...child, share: portion });
    advance(portion);
  };
  enqueue(rootListing, null);
  for (let i = 0; i < queue.length; i++) {
    await requireActive();
    const folder = queue[i];
    const { path, identity } = folder;
    let discovered: DirectoryDiscovery | undefined;
    let failure: unknown;
    try { discovered = await ports.discover(path, identity); }
    catch (error) {
      await requireActive();
      failure = error;
    }
    if (!discovered) {
      const error = failure;
      skipped(error instanceof SelectedFolderIdentityError ? 'skipIdentity' : 'skipDiscovery');
      if (error instanceof SelectedDirectoryDiscoveryError) reportOnce(error.stage, error);
      else if (!(error instanceof SelectedFolderIdentityError)) reportOnce('discoverDescendant', error);
      complete = false;
      advance(folder.share);
      continue;
    }
    await requireActive();
    const listing = discovered.listing;
    if (listing.status !== 'complete' || listing.rootId !== rootId || listing.partial) {
      reportOnce(listing.status !== 'complete' ? 'discoveryUnavailable'
        : listing.rootId !== rootId ? 'discoveryScopeMismatch' : 'discoveryPartial');
      skipped(listing.status === 'complete' && listing.partial ? 'skipPartialListing' : 'skipListing');
      complete = false;
      advance(folder.share);
      continue;
    }
    const plan: DirectoryPlan = { ...discovered, path, identity };
    let validPlan = false;
    try { validPlan = await ports.validate(plan); }
    catch (error) {
      await requireActive();
      reportOnce('validateDescendant', error);
    }
    if (!validPlan) { complete = false; skipped('skipValidation'); advance(folder.share); continue; }
    let result: T;
    try { result = await ports.index(plan); }
    catch (error) {
      await requireActive();
      reportOnce('indexDescendant', error);
      skipped('skipIndexError');
      complete = false;
      advance(folder.share);
      continue;
    }
    await requireActive();
    if (!usable(plan, result)) {
      const reason = unusable(plan, result);
      // A write can collide with another screen's work. Read it once more at the end.
      if (reason === 'skipNotIndexed' && !folder.retried) { queue.push({ ...folder, retried: true }); continue; }
      complete = false;
      skipped(reason);
      advance(folder.share);
      continue;
    }
    enqueue(listing, folder);
  }
  await requireActive();
  return { root, complete };
}
