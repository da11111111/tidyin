import { useRef, useState } from 'react';
import { Alert } from 'react-native';

import { extractionFolderName } from './archiveDestination';
import { retireAfterVerifiedExtraction } from './archiveExtractionCompletion';
import { beginWork, endWork, updateWork } from './backgroundWork';
import { reportDiagnostic, reportException } from './diagnostics';
import type { FileActionContext } from './fileActionContext';
import { createZipFile, extractRarFiles, extractZipFile } from './importFiles';
import { adTrigger } from './monetization';
import { selectionPath } from './moveSelection';
import { failureMessageKey } from './operationFailures';
import { planRarGroup, sameRarSeries } from './rarVolumes';
import { retireSources } from './retireSources';
import { cancelArchive, rarHeaders, watchArchiveProgress } from './rootFiles';
import type { ScannedEntry } from './scanPlan';
import type { LibraryMatch } from './searchLibrary';
import type { RunOperation } from './useFileOperation';
import type { TaskOutcome } from './useTaskOutcome';
import { planZipSelection, type ZipSelection } from './zipSelection';

type ArchiveContext = Pick<FileActionContext, 'db' | 'text' | 'path' | 'listing' | 'inFlight' | 'selected' | 'selection'
  | 'onCreated'>;

/** Compressing and extracting. */
export function useArchiveActions(context: ArchiveContext, outcomes: TaskOutcome, runOperation: RunOperation) {
  const { db, text, path, listing, inFlight, selected, selection, onCreated } = context;
  const { succeedTask, failTask, clearOutcome } = outcomes;
  const [zipProgress, setZipProgress] = useState<{ mode: 'compress' | 'extract'; percent: number }>();
  const archiveJob = useRef<AbortController | null>(null);
  const backgroundId = useRef<string | null>(null);
  const missingVolumes = useRef<Iterator<string> | null>(null);
  const [missingNames, setMissingNames] = useState<string[]>([]);
  const [moreMissing, setMoreMissing] = useState(false);
  const archiveWarning = useRef('');

  function requestZip(items = selected) {
    if (!items || inFlight.current) return;
    const plan = planZipSelection(items, path);
    if (plan.status !== 'ready') { failTask(text.compressFailed, text.archiveFailed); return; }
    Alert.prompt(text.archiveName, text.compressRemovesSources, [
      { text: text.cancel, style: 'cancel' },
      { text: text.compress, onPress: (name) => {
        if (!name?.trim()) return;
        const entered = name.trim();
        const filename = /\.zip$/i.test(entered) ? entered : entered + '.zip';
        runArchive('compress', plan.rootId, items.map(selectionPath), async (signal) => {
          const result = await createZipFile(db, plan.rootId, path, filename, plan.inputs.map((item) => ({
            path: item.path, fingerprint: item.expectedIdentity, prefix: item.archivePrefix.join('/'),
          })), signal);
          const retirement = await retireAfterVerifiedExtraction(result, signal, () => retireSources(db, items),
            (error) => reportException('archive', 'retireCompressedSources', error));
          if (retirement === 'partial') archiveWarning.current = text.compressSourcePartial;
          else if (retirement === 'blocked') archiveWarning.current = text.compressSourceKept;
          else if (retirement === 'pending') archiveWarning.current = text.compressSourcePending;
          if (result === 'committed') onCreated(path, filename);
          return result;
        });
      } },
    ], 'plain-text');
  }

  function requestExtract(item: ScannedEntry | LibraryMatch) {
    const target = selection(item);
    if (!target || target.kind !== 'archive' || listing.status !== 'complete' || inFlight.current
        || target.path.join('/') !== path.join('/')) return;
    if (!/\.zip$/i.test(item.name)) {
      const candidates = new Map(listing.entries.flatMap((entry) => (
        entry.kind === 'archive' && /\.(rar|[r-z]\d{2})$/i.test(entry.name) && entry.stableIdentity
          && sameRarSeries(item.name, entry.name)
          ? [[entry.name, { path: [...path, entry.name].join('/'), fingerprint: entry.stableIdentity }] as const]
          : []
      )));
      runArchive('extract', target.rootId, [...candidates.values()].map((input) => input.path), async (signal) => {
        const headers = await rarHeaders(target.rootId, [...candidates.values()]);
        if (signal.aborted) return 'cancelled';
        const volumes = [...candidates].map(([name, input]) => ({ name, header: headers[input.path] ?? 'unreadable' as const }));
        const requested = volumes.find(({ name }) => name === item.name);
        if (!requested) return 'unavailable';
        const group = planRarGroup(requested, volumes);
        if (group.status === 'missing') {
          showMissing(group.names);
          return 'missing';
        }
        if (group.status !== 'ready') return 'unavailable';
        const numbering = requested.header === 'standalone' ? 'standalone' :
          /\.(part)?0*1\.rar$/i.test(group.first) && !group.volumes.slice(1).some((name) => /\.[r-z]\d{2}$/i.test(name))
            ? 'numbered' : 'legacy';
        const folder = extractionFolderName(group.first, 'rar', numbering, listing.entries.map((entry) => entry.name));
        const inputs = group.volumes.flatMap((name) => candidates.get(name) ?? []);
        if (!folder || inputs.length !== group.volumes.length) return 'unavailable';
        const sources: ZipSelection[] = inputs.map((input, index) => ({
          rootId: target.rootId, path, name: group.volumes[index], expectedIdentity: input.fingerprint, kind: 'archive',
        }));
        return finishExtraction(() => extractRarFiles(db, target.rootId, path, folder,
          inputs.map((input) => ({ ...input, retain: 'false' })), signal, showMissing), sources, signal);
      });
      return;
    }
    const folder = extractionFolderName(item.name, 'zip', 'standalone', listing.entries.map((entry) => entry.name));
    if (!folder) { reportDiagnostic('archive', 'extractNoFolderName'); failTask(text.extractFailedTitle, text.extractFailed); return; }
    const source = selectionPath(target);
    runArchive('extract', target.rootId, [source], (signal) => finishExtraction(() =>
      extractZipFile(db, target.rootId, path, folder, source, target.expectedIdentity, signal, false), [target], signal));
  }

  async function finishExtraction(
    extract: () => ReturnType<typeof createZipFile>, sources: readonly ZipSelection[], signal: AbortSignal,
  ) {
    const result = await extract();
    const retirement = await retireAfterVerifiedExtraction(result, signal, () => retireSources(db, sources),
      (error) => reportException('archive', 'retireExtractedSources', error));
    if (retirement === 'partial') archiveWarning.current = text.archiveSourcePartial;
    else if (retirement === 'blocked') archiveWarning.current = text.archiveSourceKept;
    else if (retirement === 'pending') archiveWarning.current = text.archiveSourcePending;
    return result;
  }

  function showMissing(names: Iterable<string>) {
    missingVolumes.current = names[Symbol.iterator]();
    setMissingNames([]);
    loadMoreMissing();
  }

  function loadMoreMissing() {
    const iterator = missingVolumes.current;
    if (!iterator) return;
    const page: string[] = [];
    for (let index = 0; index < 20; index++) {
      const next = iterator.next();
      if (next.done) {
        missingVolumes.current = null;
        break;
      }
      page.push(next.value);
    }
    setMoreMissing(!!missingVolumes.current);
    setMissingNames((shown) => [...shown, ...page]);
  }

  function runArchive(mode: 'compress' | 'extract', rootId: string, held: readonly string[],
    work: (signal: AbortSignal) => ReturnType<typeof createZipFile>) {
    const controller = new AbortController();
    missingVolumes.current = null;
    setMissingNames([]);
    setMoreMissing(false);
    clearOutcome();
    const failedTitle = mode === 'compress' ? text.compressFailed : text.extractFailedTitle;
    void runOperation({ kind: mode === 'compress' ? 'Compress' : 'Extract', rootId, folders: [path], held, pendingNotice: '', perform: async () => {
      archiveJob.current = controller;
      archiveWarning.current = '';
      let progress: ReturnType<typeof watchArchiveProgress>;
      let success = false;
      let ad: Promise<void> = Promise.resolve();
      let failure: { title: string; detail: string } | undefined;
      try {
        backgroundId.current = await beginWork(mode, text[mode], text.backgroundProcessing, controller);
        ad = adTrigger(mode);
        setZipProgress({ mode, percent: 0 });
        progress = watchArchiveProgress(({ completed, total }) => {
          if (total > 0) {
            const percent = Math.min(100, Math.round(completed * 100 / total));
            setZipProgress({ mode, percent });
            updateWork(backgroundId.current, percent);
          }
        });
        const outcome = await work(controller.signal);
        success = outcome === 'committed';
        // Some endings return without a native error, so the log says how each one ended.
        if (!success) reportDiagnostic('archive', mode + outcome.replace(/[^A-Za-z0-9]/g, ''));
        if (success) updateWork(backgroundId.current, 100);
        if (outcome === 'committed') {
          if (archiveWarning.current) failure = { title: text.attention, detail: archiveWarning.current };
          return 'committed';
        }
        if (outcome === 'pending') {
          failure = { title: failedTitle, detail: text.renamePending };
          return 'pending';
        }
        const reason = failureMessageKey(outcome);
        if (outcome !== 'cancelled') {
          failure = { title: failedTitle,
            detail: reason ? text[reason] : mode === 'compress' ? text.archiveFailed : text.extractFailed };
        }
        return 'handled';
      } catch (error) {
        reportException('archive', mode, error);
        failure = { title: failedTitle, detail: text.renamePending };
        return 'pending';
      } finally {
        await endWork(backgroundId.current, success);
        backgroundId.current = null;
        await ad;
        if (failure) failTask(failure.title, failure.detail);
        else if (success) succeedTask(text.backgroundOrganized);
        progress?.remove();
        setZipProgress(undefined);
        archiveJob.current = null;
      }
    } });
  }

  function cancelRunningArchive() {
    archiveJob.current?.abort();
    cancelArchive();
  }

  function resetArchive() {
    setMissingNames([]);
    setMoreMissing(false);
  }

  return { requestZip, requestExtract, loadMoreMissing, cancelRunningArchive, resetArchive, zipProgress, missingNames, moreMissing };
}
