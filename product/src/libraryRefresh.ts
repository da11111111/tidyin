import type { SQLiteDatabase } from 'expo-sqlite';

import { readPublicDirectory } from './archiveDisposal';
import { reportException } from './diagnostics';
import { reconcileImports } from './importFiles';
import { addIndexedDates, checkInterruptedMoves, indexListing } from './libraryIndex';
import { reconcileTrashRestores } from './trash';

export async function readAndIndex(db: SQLiteDatabase, path: readonly string[], expectedRoot?: string) {
  let listing = await readPublicDirectory(db, path);
  if (expectedRoot && listing.status === 'complete' && listing.rootId !== expectedRoot) {
    return { listing, indexed: false, recoveryPending: false };
  }
  // A partial provider response cannot establish that missing indexed items were deleted.
  if (listing.status === 'complete' && listing.partial) {
    return { listing, indexed: false, recoveryPending: false };
  }
  let importRecoveryPending = false;
  if (listing.status === 'complete') {
    try { await reconcileImports(db, listing.rootId); }
    catch (error) { reportException('index', 'reconcileImports', error); importRecoveryPending = true; }
  }
  const recoveryPending = listing.status === 'complete'
    && (importRecoveryPending
      || !await checkInterruptedMoves(db, listing.rootId).catch((error) => { reportException('index', 'checkInterruptedMoves', error); return false; })
      || !await reconcileTrashRestores(db, listing.rootId).catch((error) => { reportException('index', 'reconcileTrashRestores', error); return false; }));
  const indexed = listing.status === 'complete' && !recoveryPending
    && await indexListing(db, listing, path).catch((error) => { reportException('index', 'indexListing', error); return false; });
  if (indexed && listing.status === 'complete') listing = await addIndexedDates(db, listing, path).catch((error) => { reportException('index', 'addIndexedDates', error); return listing; });
  return { listing, indexed, recoveryPending };
}
