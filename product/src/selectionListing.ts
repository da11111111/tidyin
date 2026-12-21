import type { DirectoryListing } from './rootFiles';

type CompleteListing = Extract<DirectoryListing, { status: 'complete' }>;
// A partial selection may be displayed once after navigation. It is never
// persisted as a complete snapshot or reused for a later visit.
let selected: { listing: CompleteListing; at: number } | null = null;
export function handoffPartialSelection(listing: CompleteListing) {
  selected = listing.partial ? { listing, at: Date.now() } : null;
}
export function takePartialSelection() {
  const current = selected;
  selected = null;
  return current && Date.now() - current.at < 30_000 ? current.listing : undefined;
}
