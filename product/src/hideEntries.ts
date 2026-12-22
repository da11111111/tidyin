/** The list as it looks once these paths are gone, shown while the files are still being moved. */
export function withoutEntries<T extends { status: string; entries?: readonly { name: string }[] }>(
  listing: T, folder: readonly string[], paths: readonly string[],
): T {
  if (listing.status !== 'complete' || !listing.entries) return listing;
  const gone = new Set(paths);
  return { ...listing, entries: listing.entries.filter(({ name }) => !gone.has([...folder, name].join('/'))) };
}
