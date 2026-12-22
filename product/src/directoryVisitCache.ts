import type { readAndIndex } from './libraryRefresh';

export type DirectoryVisitResult = Awaited<ReturnType<typeof readAndIndex>>;
type Visit = { generation: number; identity: string | null; result: DirectoryVisitResult };

/** Compare only stored identities for display; file actions verify the source separately. */
export function matchesDirectoryVisit(visit: { identity: string | null }, snapshot: { identity: string | null } | null) {
  return snapshot !== null && visit.identity === snapshot.identity;
}

/** Whether a re-read shows exactly what is already on screen, so nothing needs redrawing. */
export function sameListing(a: DirectoryVisitResult['listing'], b: DirectoryVisitResult['listing']) {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

// Only listings with a complete status and no pending recovery are reused.
export function createDirectoryVisitCache(limit = 128) {
  const visits = new Map<string, Visit>();
  return {
    remember(path: readonly string[], result: DirectoryVisitResult, generation: number, identity: string | null = null) {
      if (result.listing.status !== 'complete' || result.recoveryPending) return;
      const key = JSON.stringify(path);
      visits.delete(key);
      visits.set(key, { generation, identity, result });
      if (visits.size > limit) visits.delete(visits.keys().next().value!);
    },
    get(path: readonly string[], generation: number) {
      const key = JSON.stringify(path);
      const visit = visits.get(key);
      if (visit && visit.generation !== generation) { visits.delete(key); return undefined; }
      return visit;
    },
    clear() { visits.clear(); },
    reconcile(update: (path: readonly string[], result: DirectoryVisitResult) => DirectoryVisitResult | undefined) {
      for (const [key, visit] of visits) {
        const next = update(JSON.parse(key) as string[], visit.result);
        if (next) visit.result = next;
        else visits.delete(key);
      }
    },
  };
}
