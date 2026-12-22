import { reportDiagnostic, reportException } from './diagnostics.ts';
import { identityDifference } from './fileIdentity.ts';
import { classifyMove, type FileObservation } from './moveRecovery.ts';

type ImportAddress = {
  staged: string;
  destination: string;
  fingerprint: string;
};

type ImportEvidence = 'published' | 'staged' | 'pending';

export function classifyImport(
  address: ImportAddress, staged: FileObservation, destination: FileObservation,
): ImportEvidence {
  if (!address.staged || !address.destination || address.staged === address.destination) return 'pending';
  const evidence = classifyMove(address.fingerprint, staged, destination);
  if (evidence === 'moved') return 'published';
  if (evidence === 'unchanged') return 'staged';
  return 'pending';
}

type ImportPorts = {
  inspect: (path: string) => Promise<FileObservation>;
  // Promote only the verified staging file, with an exclusive destination rename.
  publish: (address: ImportAddress) => Promise<void>;
  markPublishing: () => Promise<boolean>;
  commit: () => Promise<boolean>;
  wait?: (ms: number) => Promise<void>;
};

/** A share can refuse to read a file for a moment after it was renamed into place. */
const confirmDelays = [500, 1000, 2000];
const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** The journal already holds the staging fingerprint from verification. Passing false
 * is the restart path, which reconciles evidence without repeating a file operation.
 */
export async function publishImport(
  ports: ImportPorts, address: ImportAddress, attempt: boolean,
): Promise<'committed' | 'blocked' | 'pending'> {
  // Set only when our own exclusive rename returned without an error.
  let renamed = false;
  let difference = 'destinationUnseen';
  async function evidence(): Promise<ImportEvidence> {
    try {
      const [staged, destination] = await Promise.all([ports.inspect(address.staged), ports.inspect(address.destination)]);
      const found = classifyImport(address, staged, destination);
      if (found !== 'pending') return found;
      if (staged.state !== 'absent') difference = 'stagedRemains';
      else if (destination.state === 'present' && destination.fingerprint) {
        difference = identityDifference(address.fingerprint, destination.fingerprint);
        // A share may report other times once the file has its final name. The rename cannot
        // overwrite, so the file there is the one just verified when its size is unchanged.
        const [written, seen] = [address.fingerprint.split(':'), destination.fingerprint.split(':')];
        if (renamed && written.length === 7 && seen.length === 7 && written[2] === seen[2]) {
          reportDiagnostic('importRecovery', difference);
          return 'published';
        }
      } else difference = 'destinationUnseen';
      return 'pending';
    } catch (error) { reportException('importRecovery', 'inspect', error);
      return 'pending';
    }
  }
  if (attempt) {
    const before = await evidence();
    if (before !== 'staged' || !await ports.markPublishing()) return before === 'pending' ? 'pending' : 'blocked';
    try {
      await ports.publish(address);
      renamed = true;
    } catch (error) { reportException('importRecovery', 'publish', error);
      // Some providers commit the rename before returning an error.
    }
  }
  let after = await evidence();
  // Only for the attempt just made: restart reconciliation answers from what is there now.
  for (const delay of attempt ? confirmDelays : []) {
    if (after === 'published') break;
    await (ports.wait ?? pause)(delay);
    after = await evidence();
  }
  if (after !== 'published') {
    if (attempt) {
      reportDiagnostic('importRecovery', 'unconfirmed', 'error');
      reportDiagnostic('importRecovery', difference, 'error');
    }
    return 'pending';
  }
  return await ports.commit() ? 'committed' : 'pending';
}

/** Cleans up an operation that already gave up: its verified staging copy is still there
 * and nothing took the destination name. The source is untouched, so the copy is removed
 * and the operation is closed as failed. Anything less certain is left as it is.
 */
export async function discardAbandonedImport(
  ports: {
    inspect: ImportPorts['inspect'];
    discard: (address: ImportAddress) => Promise<boolean>;
    close: () => Promise<boolean>;
  }, address: ImportAddress,
): Promise<boolean> {
  try {
    const [staged, destination] = await Promise.all([ports.inspect(address.staged), ports.inspect(address.destination)]);
    if (classifyImport(address, staged, destination) !== 'staged' || !await ports.discard(address)) return false;
    return await ports.close();
  } catch (error) { reportException('importRecovery', 'discard', error);
    return false;
  }
}
