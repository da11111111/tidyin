import { reportDiagnostic, reportException } from './diagnostics.ts';
import { sameEntryIdentity } from './fileIdentity.ts';
export type FileObservation =
  | { state: 'present'; fingerprint: string | null }
  | { state: 'absent' }
  | { state: 'unknown' };

export type MoveEvidence = 'moved' | 'unchanged' | 'pending';

export function classifyMove(
  expected: string,
  source: FileObservation,
  destination: FileObservation,
): MoveEvidence {
  if (!expected) return 'pending';
  // SMB renumbers files on later listings: the number alone does not make it another file, and
  // an operation judged "ambiguous" for that would stay unfinished and block the whole folder.
  if (source.state === 'absent' && destination.state === 'present' && sameEntryIdentity(expected, destination.fingerprint)) {
    return 'moved';
  }
  if (destination.state === 'absent' && source.state === 'present' && sameEntryIdentity(expected, source.fingerprint)) {
    return 'unchanged';
  }
  return 'pending';
}

type MoveAddress = { source: string; destination: string; fingerprint: string };

type JournalState = 'planned' | 'running' | 'destination_verified' | 'source_removed' | 'needs_recovery';

type MovePorts = {
  inspect: (relativePath: string) => Promise<FileObservation>;
  // Revalidates the source under coordination and performs an exclusive, same-volume move.
  moveExclusive: (address: MoveAddress) => Promise<void>;
  advance: (from: JournalState, to: JournalState) => Promise<boolean>;
  cancelUnchanged: (from: 'running' | 'needs_recovery') => Promise<boolean>;
  // Update the index and commit the journal item in a single SQLite transaction.
  commitIndex: (address: MoveAddress) => Promise<boolean>;
};

async function verify(ports: MovePorts, address: MoveAddress): Promise<MoveEvidence> {
  try {
    const [source, destination] = await Promise.all([
      ports.inspect(address.source), ports.inspect(address.destination),
    ]);
    return classifyMove(address.fingerprint, source, destination);
  } catch (error) { reportException('moveRecovery', 'inspect', error);
    return 'pending';
  }
}

/** The journal intent must exist before this function is invoked. */
export async function executeMove(
  ports: MovePorts,
  address: MoveAddress,
): Promise<'committed' | 'blocked' | 'pending'> {
  if (address.source === address.destination || await verify(ports, address) !== 'unchanged') return 'blocked';
  if (!await ports.advance('planned', 'running')) return 'blocked';
  try {
    await ports.moveExclusive(address);
  } catch (error) { reportException('moveRecovery', 'move', error);
    // An interrupted provider request can have completed on disk. Inspect both paths.
  }
  return reconcileMove(ports, address, 'running');
}

/** On restart or after a provider error, inspect the evidence. Never repeat the file operation. */
export async function reconcileMove(
  ports: MovePorts,
  address: MoveAddress,
  from: Exclude<JournalState, 'planned'>,
): Promise<'committed' | 'blocked' | 'pending'> {
  const evidence = await verify(ports, address);
  if (evidence === 'unchanged' && (from === 'running' || from === 'needs_recovery')) {
    return await ports.cancelUnchanged(from) ? 'blocked' : 'pending';
  }
  if (evidence !== 'moved') {
    reportDiagnostic('moveRecovery', 'ambiguous');
    if (from !== 'needs_recovery') await ports.advance(from, 'needs_recovery');
    return 'pending';
  }

  if ((from === 'running' || from === 'needs_recovery') && !await ports.advance(from, 'destination_verified')) {
    return 'pending';
  }
  if (from !== 'source_removed' && !await ports.advance('destination_verified', 'source_removed')) {
    return 'pending';
  }
  return await ports.commitIndex(address) ? 'committed' : 'pending';
}
