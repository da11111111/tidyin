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

/** The identity the native module gives an entry on a network share (F20): the
 * same parts with the provider's file number set to 0. */
export function networkIdentity(identity: string) {
  const parts = identity.split(':');
  const folder = parts[0] === 'folder';
  const number = folder && parts.length === 5 ? 2 : parts.length === 7 ? 1 : -1;
  if (number < 0 || !parts.slice(folder ? 1 : 0).every((part) => /^-?\d+$/.test(part))) return identity;
  parts[number] = '0';
  return parts.join(':');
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

type IdentityMemory = { get: () => Promise<string | null>; set: (identity: string) => Promise<void> };

/** Try the identity that worked before (else the saved one), which can be
 * answered from a cache without touching the file, and ask for the present one
 * only when that fails. A memory failure never fails the read. */
export async function readWithCurrentIdentity<T>(
  saved: string, read: (identity: string) => Promise<T | null>, observe: () => Promise<Observed>,
  memory?: IdentityMemory,
): Promise<T | null> {
  const remembered = await memory?.get().catch(() => null);
  // Never accept a remembered value that is more than a renumbering away.
  const tried = remembered && sameEntryIdentity(saved, remembered) ? remembered : saved;
  const first = await read(tried);
  if (first !== null) return first;
  const current = await currentIdentity(saved, observe);
  if (current === tried) return null;
  const result = await read(current);
  if (result !== null) await memory?.set(current).catch(() => {});
  return result;
}

/** Before a move or a delete: take over a file number the provider has changed since the
 * entry was indexed, so the operation itself can still check the identity exactly. */
export async function adoptRenumberedIdentity(
  db: { runAsync: (sql: string, ...args: string[]) => Promise<unknown> },
  rootId: string, path: string, saved: string, observe: () => Promise<Observed>,
): Promise<string> {
  const current = await currentIdentity(saved, observe);
  if (current !== saved) await db.runAsync(
    "UPDATE items SET provider_id = ? WHERE root_id = ? AND relative_path = ? AND provider_id = ? AND state = 'active';",
    current, rootId, path, saved,
  );
  return current;
}
