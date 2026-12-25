import { sameDiscoveredFolders, SelectedDirectoryDiscoveryError, type DirectoryPlan } from './optimizeDirectories.ts';
import type { DirectoryListing } from './rootFiles';
import { sameEntryIdentity } from './fileIdentity.ts';
import { SelectedFolderIdentityError } from './selectedDirectoryIdentity.ts';

type Snapshot = { listing: Extract<DirectoryListing, { status: 'complete' }>; identity: string | null };
async function readDiscoveryStage<T>(stage: SelectedDirectoryDiscoveryError['stage'], read: () => Promise<T>) {
  try { return await read(); }
  catch (error) { throw new SelectedDirectoryDiscoveryError(stage, error); }
}

/** Read snapshots first, and verify a fresh provider listing on both sides of the read. */
export function createSelectedDirectoryDiscovery(ports: {
  active: () => Promise<boolean>;
  validateIdentity: (path: readonly string[], identity: string | null) => Promise<boolean>;
  snapshot: (path: readonly string[]) => Promise<Snapshot | null>;
  revision: (path: readonly string[], identity: string | null) => Promise<string>;
  read: (path: readonly string[]) => Promise<DirectoryListing>;
  signal: AbortSignal;
  /** Whether a saved folder still holds the same names. Left out, what was saved is trusted. */
  unchanged?: (path: readonly string[], saved: Snapshot['listing']) => Promise<boolean>;
}) {
  const active = async () => !ports.signal.aborted && await ports.active() && !ports.signal.aborted;
  const requireActive = async () => {
    if (!await active()) throw new Error('Folder scope changed');
  };
  return {
    async discover(path: readonly string[], identity: string | null) {
      await requireActive();
      const rootValidated = path.length ? true : await ports.validateIdentity(path, identity);
      const saved = await readDiscoveryStage('discoverySnapshotError', () => ports.snapshot(path));
      await requireActive();
      if (rootValidated && saved && sameEntryIdentity(saved.identity, identity)) {
        const { unchanged } = ports;
        const same = !unchanged || await readDiscoveryStage('discoveryProviderError', () => unchanged(path, saved.listing));
        await requireActive();
        if (same) return { listing: saved.listing, cached: true };
      }
      if (path.length && !await ports.validateIdentity(path, identity)) throw new SelectedFolderIdentityError();
      const revision = await readDiscoveryStage('discoveryRevisionError', () => ports.revision(path, identity));
      await requireActive();
      const listing = await readDiscoveryStage('discoveryProviderError', () => ports.read(path));
      await requireActive();
      if (path.length && !await ports.validateIdentity(path, identity)) throw new SelectedFolderIdentityError();
      await requireActive();
      return { listing, cached: false, revision };
    },
    async validate(plan: DirectoryPlan) {
      if (!await active()) return false;
      if (!plan.cached) return (!plan.path.length || await ports.validateIdentity(plan.path, plan.identity)) && await active();
      if (!plan.path.length && !await ports.validateIdentity(plan.path, plan.identity)) return false;
      const saved = await ports.snapshot(plan.path);
      return !!saved && sameEntryIdentity(saved.identity, plan.identity) && plan.listing.status === 'complete'
        && sameDiscoveredFolders(plan.listing, saved.listing) && await active();
    },
  };
}
