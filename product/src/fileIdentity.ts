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
