type RootResult = {
  listing: { status: string; rootId?: string; partial?: boolean };
  indexed: boolean; recoveryPending: boolean; cached: boolean;
};

/** Recheck native access on explicit selection before reusing a complete root. */
export async function findReusableDirectory<T extends RootResult>(
  previous: string | null, root: string, signal: AbortSignal,
  ports: { activeRoot: () => Promise<string | null>; validateRoot: () => Promise<boolean>;
    readRoot: () => Promise<T>; completeSnapshots: () => Promise<boolean> },
): Promise<T | null> {
  if (!previous || previous !== root || signal.aborted || await ports.activeRoot() !== root) return null;
  if (signal.aborted || !await ports.validateRoot() || signal.aborted) return null;
  const result = await ports.readRoot();
  if (signal.aborted || result.listing.status !== 'complete' || result.listing.rootId !== root
      || result.listing.partial || !result.indexed || result.recoveryPending || !result.cached) return null;
  if (!await ports.completeSnapshots() || signal.aborted || await ports.activeRoot() !== root) return null;
  return signal.aborted ? null : result;
}
