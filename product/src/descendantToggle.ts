type Listing = { status: string; entries?: readonly { kind: string }[] };

/** The book icon is offered below the top list, only where folders are nested. */
export function showsDescendantToggle(listing: Listing, depth: number, returning: boolean, active: boolean) {
  return depth > (returning ? 1 : 0)
    && (active || (listing.status === 'complete' && !!listing.entries?.some(({ kind }) => kind === 'folder')));
}
