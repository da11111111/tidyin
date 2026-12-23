import { useEffect, useState } from 'react';

import { readSetting, saveSetting } from './database';
import { reportDiagnostic, reportException } from './diagnostics';
import { directoryBackgroundRefresh } from './directoryBackgroundRefresh';
import type { FileActionContext } from './fileActionContext';
import { sameEntryIdentity } from './fileIdentity';
import { readAndIndex } from './libraryRefresh';
import { purgeItems } from './retireSources';
import { isNetworkRoot } from './rootFiles';
import { listTrash, restoreTrash, trashSelected } from './trash';
import { planTrashSelection } from './trashPlan';
import { showRefreshed, type RunOperation } from './useFileOperation';
import type { ZipSelection } from './zipSelection';

const permanentDeleteSetting = 'permanentDeleteOnDelete';

type TrashContext = Pick<FileActionContext, 'db' | 'text' | 'path' | 'listing' | 'indexed' | 'restoringTrash' | 'clearRestoringTrash'
  | 'inFlight' | 'setSelected' | 'setLoading' | 'setNotice' | 'succeed' | 'setLeavingPaths' | 'setListing' | 'setIndexed'
  | 'onRefreshed' | 'setRecoveryPending'>;

/** Deleting, and putting deleted entries back into a chosen folder. */
export function useTrashActions(context: TrashContext, runOperation: RunOperation) {
  const { db, text, path, listing, indexed, restoringTrash, clearRestoringTrash, inFlight: inFlightRef, setSelected, setLoading,
    setNotice, succeed, setLeavingPaths, setIndexed } = context;
  const [trashConfirmationEntries, setTrashConfirmationEntries] = useState<readonly ZipSelection[] | null>(null);
  const [permanentDelete, setPermanentDelete] = useState(false);
  const [deletePreferenceReady, setDeletePreferenceReady] = useState(false);
  const [deletePreferenceSaving, setDeletePreferenceSaving] = useState(false);
  const [networkDelete, setNetworkDelete] = useState(false);

  useEffect(() => {
    let active = true;
    void readSetting(db, permanentDeleteSetting).then((value) => {
      if (active) setPermanentDelete(value === true);
    }).catch((error) => {
      reportException('index', 'readPermanentDeleteSetting', error);
      if (active) setNotice(text.trashBlocked);
    }).finally(() => {
      if (active) setDeletePreferenceReady(true);
    });
    return () => { active = false; };
  }, [db, setNotice, text.trashBlocked]);

  async function updatePermanentDelete(value: boolean) {
    if (deletePreferenceSaving || !deletePreferenceReady) return;
    setDeletePreferenceSaving(true);
    try {
      await saveSetting(db, permanentDeleteSetting, value);
      setPermanentDelete(value);
    } catch (error) {
      reportException('index', 'savePermanentDeleteSetting', error);
      setNotice(text.trashBlocked);
    } finally {
      setDeletePreferenceSaving(false);
    }
  }

  function requestTrash(entries: readonly ZipSelection[]) {
    if (!entries.length || inFlightRef.current) return;
    if (!deletePreferenceReady) { setNotice(text.trashBlocked); return; }
    // The dialog opens only once we know whether this folder can keep a copy.
    void isNetworkRoot(entries[0].rootId).then((network) => {
      setNetworkDelete(network);
      setTrashConfirmationEntries(entries);
    });
  }

  function cancelTrashConfirmation() {
    setTrashConfirmationEntries(null);
  }

  async function confirmTrashConfirmation() {
    const entries = trashConfirmationEntries;
    const plan = entries && planTrashSelection(entries);
    if (!entries || !plan || inFlightRef.current) { reportDiagnostic('trash', !plan ? 'selectionRejected' : 'busy'); return; }
    directoryBackgroundRefresh.cancel();
    setTrashConfirmationEntries(null);
    inFlightRef.current = true;
    setLoading(true);
    setNotice('');
    try {
      const itemIDs: string[] = [];
      const selections: ZipSelection[] = [];
      for (const item of plan.items) {
        const row = await db.getFirstAsync<{ id: string; identity: string | null }>(
          `SELECT id, provider_id AS identity FROM items WHERE root_id = ? AND relative_path = ?
           AND kind = ? AND state = 'active';`,
          plan.rootId, item.originalPath, item.kind,
        );
        if (!row) { reportDiagnostic('trash', 'selectedRowMissing'); setNotice(text.trashBlocked); return; }
        // The list may hold the number this file had before SMB gave it a new one.
        if (!row.identity || !sameEntryIdentity(row.identity, item.expectedIdentity ?? null)) {
          reportDiagnostic('trash', 'selectedIdentityChanged'); setNotice(text.trashBlocked); return;
        }
        itemIDs.push(row.id);
        selections.push({ ...item, kind: item.kind as ZipSelection['kind'], expectedIdentity: row.identity });
      }
      // All of them leave the screen at once; a share can only move them one after another.
      setLeavingPaths(new Set(plan.items.map((item) => item.originalPath)));
      const permanent = networkDelete || permanentDelete;
      const moved = await trashSelected(db, selections, permanent);
      if (moved === 'blocked' || moved === 'pending') { setNotice(text.trashBlocked); return; }

      const complete = moved === 'committed';
      const refreshed = await readAndIndex(db, path, plan.rootId);
      showRefreshed(context, refreshed);
      if (complete) {
        setSelected(null);
        succeed();
      }
      else setNotice(permanent ? text.purgeFailed : text.trashBlocked);
      // The entries are already out of the list. Removing them for good can take long,
      // so it goes on behind the screen; anything left over is retried later.
      if (permanent) removeForGood(plan.rootId, itemIDs);
    } catch (error) {
      reportException('index', 'confirmDelete', error);
      setNotice(permanentDelete ? text.purgeFailed : text.trashBlocked);
      setIndexed(false);
    } finally {
      setLeavingPaths(null);
      inFlightRef.current = false;
      setLoading(false);
    }
  }

  function removeForGood(rootId: string, itemIDs: readonly string[]) {
    void purgeItems(db, rootId, itemIDs).then((done) => { if (!done) setNotice(text.purgeFailed); })
      .catch((error) => { reportException('index', 'purgeDeleted', error); setNotice(text.purgeFailed); });
  }

  function restoreHere() {
    if (!restoringTrash.length || !indexed || listing.status !== 'complete' || inFlightRef.current) return;
    const rootId = listing.rootId;
    runOperation(async () => {
      const wanted = new Set(restoringTrash);
      const sources = (await listTrash(db, rootId)).filter((entry) => wanted.has(entry.id));
      let restored = 0;
      for (const entry of sources) {
        if (await restoreTrash(db, rootId, entry, path) === 'committed') restored++;
      }
      clearRestoringTrash();
      if (restored !== wanted.size) setNotice(text.restoreFailed);
      else succeed();
      return restored ? 'committed' : 'handled';
    });
  }

  return { requestTrash, trashConfirmationEntries, permanentDelete, networkDelete, deletePreferenceReady, deletePreferenceSaving,
    updatePermanentDelete, cancelTrashConfirmation, confirmTrashConfirmation, restoreHere };
}
