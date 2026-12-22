/** Compare native identities for reading and indexing. SMB providers assign new
 * file numbers (inodes) on later listings, so the number alone may differ while
 * device, creation time and, for files, size and modification time all match.
 * Callers must already compare the same path. File operations stay exact. */
export function sameEntryIdentity(a: string | null, b: string | null) {
  if (a === b) return true;
  if (a === null || b === null) return false;
  const left = a.split(':');
  const right = b.split(':');
  // folder:dev:ino:birth:birthNs  /  dev:ino:size:birth:birthNs:modified:modifiedNs
  const number = left[0] === 'folder' && left.length === 5 ? 2 : left.length === 7 ? 1 : -1;
  return number >= 0 && left.length === right.length
    && left.every((part, index) => index === number || part === right[index]);
}

type Observed = { state: string; fingerprint?: string | null };

/** The identity to hand to the native reader: the file's present one when it
 * differs from the saved one only by renumbering, otherwise the saved one, so a
 * replaced file is still rejected. */
export async function currentIdentity(saved: string, observe: () => Promise<Observed>): Promise<string> {
  const seen = await observe().catch(() => null);
  return seen?.state === 'present' && seen.fingerprint && sameEntryIdentity(saved, seen.fingerprint)
    ? seen.fingerprint : saved;
}

/** Try the saved identity first, which can be answered from a cache without
 * touching the file, and ask for the present one only when that fails. */
export async function readWithCurrentIdentity<T>(
  saved: string, read: (identity: string) => Promise<T | null>, observe: () => Promise<Observed>,
): Promise<T | null> {
  const first = await read(saved);
  if (first !== null) return first;
  const current = await currentIdentity(saved, observe);
  return current === saved ? null : read(current);
}
