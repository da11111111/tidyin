import type { PhotoSaveItem, PhotoSaveResult } from './photoSaving.ts';
import { requireOptionalNativeModule } from 'expo';
import { clearDevelopmentDiagnostics, performanceNow, reportDiagnostic, reportException, reportPerformance, setDiagnosticSink, setPerformanceSink } from './diagnostics.ts';
import { createRootProbe, type ProbeCheck, type ProbeRow } from './rootProbe.ts';

import type { ScannedEntry } from './scanPlan';
import type { FileObservation } from './moveRecovery';
import { identityDifference, readWithCurrentIdentity, rememberedIdentity } from './fileIdentity.ts';
import { traceLibraryEvent } from './libraryInteractionTrace';
import { forgetThumbnailIdentities, thumbnailIdentityMemory } from './thumbnailIdentities';
import { clearPreviewCache, refreshPreviewCache } from './previewCache';
import { clearPartialDirectories } from './partialDirectoryCache';
import type { StageFailure } from './operationFailures';

export type DirectoryListing =
  | { status: 'complete'; label: string; directoryLabel?: string; rootId: string; entries: ScannedEntry[];
      availableBytes?: number; partial?: boolean; skippedCount?: number; nativeReadMs?: number }
  | { status: 'unselected' | 'needs_access' | 'missing' | 'incomplete' | 'unavailable' };

type RootFilesModule = {
  backupPolicy: () => Promise<'eligible' | 'excluded' | 'unknown'>;
  storageStats: () => Promise<{ total: number; free: number; cache: number } | null>;
  configureThumbnailCache: (limit: number, quality: string) => Promise<boolean>;
  configureThumbnailQuality?: (quality: string) => Promise<boolean>;
  clearThumbnailCache: () => Promise<boolean>;
  clearDiagnostics: () => Promise<boolean>;
  exportDiagnostics: () => Promise<'shared' | 'empty' | 'cancelled' | 'failed'>;
  readDevelopmentDiagnostics?: () => Promise<string>;
  recordDiagnostic?: (operation: string, stage: string, category: string, nativeCode: number | null) => void;
  recordDiagnosticDetails?: (operation: string, stage: string, category: string, nativeCode: number | null,
    reason: string, source: string | null, line: number | null) => void;
  recordPerformance?: (stage: string, elapsedMs: number, count: number, cached: boolean) => void;
  trashUptimeMs: () => number;
  isNetworkRoot?: (rootId: string) => Promise<boolean>;
  appTrashAvailable?: () => boolean;
  keepsNoTrash?: (rootId: string) => Promise<boolean>;
  verifyTrashContents: (rootId: string, path: string, owner: string, manifest: Record<string, string>) => Promise<boolean>;
  purgeTrash: (rootId: string, path: string, owner: string, manifest: Record<string, string>) => Promise<'removed' | 'unchanged' | 'pending'>;
  pickImportFiles: () => Promise<PickedFile[]>;
  pickImportPhotos: () => Promise<PickedFile[]>;
  stageImport: (rootId: string, token: string, staged: string) => Promise<StagedFile>;
  stageZip: (rootId: string, staged: string, inputs: readonly ZipInput[]) => Promise<StagedFile>;
  stageZipExtraction: (rootId: string, source: string, identity: string, staged: string, retainCopy: boolean) => Promise<StagedFile>;
  stageRarExtraction: (rootId: string, entries: readonly RarInput[], staged: string) => Promise<StagedFile>;
  rarHeaders: (rootId: string, entries: readonly RarInput[]) => Promise<Record<string, RarHeader>>;
  cancelArchive: () => void;
  sameImportedBytes: (rootId: string, staged: string, fingerprint: string, candidate: string, candidateId: string) => Promise<boolean>;
  discardStagedImport: (rootId: string, staged: string, fingerprint: string) => Promise<boolean>;
  cancelImport: () => void;
  releaseImportSources: () => void;
  removeImportedOriginal: (rootId: string, token: string, path: string, identity: string, digest: string) => Promise<boolean>;
  addListener: {
    (event: 'onImportProgress', listener: (event: ImportProgress) => void): { remove(): void };
    (event: 'onArchiveProgress', listener: (event: ArchiveProgress) => void): { remove(): void };
    (event: 'onDirectoryProgress', listener: (event: DirectoryProgress) => void): { remove(): void };
  };
  descendantAccessibilityLabel: (language: string) => string | null;
  selectRoot: () => Promise<boolean>;
  folderHistory?: () => Promise<RecentFolder[]>;
  openRecentFolder?: (id: string) => Promise<SmbAnswer>;
  removeRecentFolder?: (id: string) => Promise<boolean>;
  smbShares?: (server: string, user: string, password: string) => Promise<SmbAnswer>;
  smbFolders?: (server: string, user: string, password: string, share: string, path: string) => Promise<SmbAnswer>;
  smbManage?: (server: string, user: string, password: string, share: string, path: string, remember: boolean) => Promise<SmbAnswer>;
  smbCancel?: () => void;
  isSharedRoot?: (rootId: string) => boolean;
  isWritableShare?: (rootId: string) => boolean;
  smbWriteDenied?: (rootId: string) => boolean;
  retireShareSources?: (rootId: string) => Promise<'committed' | 'partial' | 'blocked'>;
  smbLastFailure?: () => { reason: string; code: string; step?: string } | null;
  probeRoot?: (check: ProbeCheck, attempts: number, intervalMs: number) => Promise<ProbeRow[]>;
  readDirectory: (segments: readonly string[]) => Promise<DirectoryListing>;
  readDirectoryWithProgress?: (segments: readonly string[], request: string) => Promise<DirectoryListing>;
  readDirectoryChanges?: (segments: readonly string[], known: readonly string[]) => Promise<DirectoryListing & { kept?: readonly string[] }>;
  activeRootId: () => Promise<string | null>;
  validateDirectory?: (rootId: string, segments: readonly string[], identity: string | null) => Promise<boolean>;
  thumbnail: (rootId: string, path: string, identity: string, video: boolean, timeMs: number) => Promise<string | null>;
  /** Missing from installed builds that make and look up pictures in one line. */
  savedThumbnail?: (rootId: string, path: string, identity: string, video: boolean, timeMs: number,
    revision: Record<string, number>) => Promise<string | null>;
  videoDuration?: (rootId: string, path: string, identity: string, revision: Record<string, number>) => Promise<number | null>;
  thumbnailWithRevision?: (rootId: string, path: string, identity: string, video: boolean, timeMs: number,
    revision: { modifiedAt: number; sizeBytes: number }) => Promise<string | null>;
  coverImage: (rootId: string, path: string, identity: string, video: boolean, timeMs: number) => Promise<string | null>;
  observeFile: (rootId: string, path: string) => Promise<FileObservation>;
  moveExclusive: (rootId: string, source: string, destination: string, fingerprint: string) => Promise<void>;
  createFolder: (rootId: string, path: string) => Promise<void>;
  saveToPhotos?: (rootId: string, path: string, identity: string | null, video: boolean) => Promise<PhotoSaveResult>;
  openMedia: (
    rootId: string, path: string, identity: string | null, video: boolean, resumeMs: number, options: Record<string, string>,
  ) => Promise<MediaResult>;
};

type MediaResult =
  | { status: 'unavailable'; reason?: string; detail?: string }
  | { status: 'closed'; positionMs?: number; durationMs?: number; completed?: boolean; fullscreen?: boolean;
        photoIndex?: number; action?: 'previous' | 'next' | 'advance' | 'favorite' | 'cover';
        /** Set by the viewer that pages through photos and videos by itself. */
        mediaIndex?: number;
        playbacks?: { index: number; positionMs: number; durationMs?: number; completed?: boolean }[] };

const rootFiles = requireOptionalNativeModule<RootFilesModule>('TidyinFiles');
if (__DEV__) {
  // React Native DevTools console. Never request a directory on startup.
  Object.assign(globalThis, { tidyinProbeRoot: createRootProbe(rootFiles) });
}
setDiagnosticSink((operation, stage, category, nativeCode, context) => {
  if (context && rootFiles?.recordDiagnosticDetails) {
    rootFiles.recordDiagnosticDetails(operation, stage, category, nativeCode, context.reason, context.source ?? null, context.line ?? null);
  } else {
    rootFiles?.recordDiagnostic?.(operation, stage, category, nativeCode);
  }
});
setPerformanceSink((stage, elapsedMs, count, cached) => rootFiles?.recordPerformance?.(stage, elapsedMs, count, cached));

export async function clearDiagnostics() {
  const cleared = await (rootFiles?.clearDiagnostics() ?? Promise.resolve(false));
  if (cleared) clearDevelopmentDiagnostics();
  return cleared;
}

export function readDevelopmentDiagnostics() { return rootFiles?.readDevelopmentDiagnostics?.(); }
export function exportDiagnostics() {
  return rootFiles?.exportDiagnostics() ?? Promise.resolve('failed' as const);
}
export function storageStats() { return rootFiles?.storageStats() ?? Promise.resolve(null); }
export function backupPolicy() { return rootFiles?.backupPolicy() ?? Promise.resolve('unknown' as const); }
export async function configureThumbnailQuality(quality: string) {
  // Older installed builds only support the legacy limit API.
  const result = await (rootFiles?.configureThumbnailQuality?.(quality)
    ?? rootFiles?.configureThumbnailCache(1_000_000_000, quality) ?? Promise.resolve(false));
  if (result) clearPreviewCache();
  return result;
}
export async function clearThumbnailCache() {
  const result = await (rootFiles?.clearThumbnailCache() ?? Promise.resolve(false));
  await forgetThumbnailIdentities().catch((error) => reportException('thumbnailCache', 'forget', error));
  clearPreviewCache();
  return result;
}

/** False where the native module cannot tell, which keeps deletions recoverable. */
export async function isNetworkRoot(rootId: string) {
  try { return await (rootFiles?.isNetworkRoot?.(rootId) ?? Promise.resolve(false)); }
  catch (error) { reportException('trash', 'isNetworkRoot', error); return false; }
}
/** False on a build from before the app's own trash, which would make its folder in the root. */
export function appTrashAvailable() { return rootFiles?.appTrashAvailable?.() === true; }
/** A share, or a drive other than the iPhone's own: a delete there is for good. */
export function keepsNoTrash(rootId: string) { return rootFiles?.keepsNoTrash?.(rootId) ?? isNetworkRoot(rootId); }
export function trashUptimeMs() { return rootFiles?.trashUptimeMs?.() ?? null; }
export function verifyTrashContents(rootId: string, path: string, owner: string, manifest: Record<string, string>) {
  return rootFiles?.verifyTrashContents?.(rootId, path, owner, manifest) ?? Promise.resolve(false);
}
export async function purgeTrash(rootId: string, path: string, owner: string, manifest: Record<string, string>) {
  try { return await (rootFiles?.purgeTrash?.(rootId, path, owner, manifest) ?? Promise.resolve('unchanged' as const)); }
  finally { clearPartialDirectories(rootId); refreshPreviewCache(); }
}

export type PickedFile = { id: string; name: string };
type StagedFile = { status: 'verified'; fingerprint: string; sha256: string; bytes: number }
  | { status: 'cancelled' | StageFailure }
  | { status: 'missing'; names: string[] };
export type ZipInput = { path: string; fingerprint: string; prefix: string };
export type RarInput = { path: string; fingerprint: string; retain?: 'false' };
type RarHeader = 'standalone' | 'first' | 'continuation' | 'unreadable';
type ImportProgress = { id: string; copied: number; total: number };
type ArchiveProgress = { completed: number; total: number };
/** The parts of connecting to a share, in order. */
export type ConnectStep = 'connect' | 'signin' | 'read';
export type DirectoryProgress = {
  stage: 'select' | 'read' | 'connect'; step?: ConnectStep; request?: string; completed?: number; total?: number;
};

export function watchDirectoryProgress(listener: (event: DirectoryProgress) => void) {
  return rootFiles?.addListener('onDirectoryProgress', listener);
}

export function pickImportFiles() {
  return rootFiles?.pickImportFiles?.() ?? Promise.resolve([]);
}

export function pickImportPhotos() {
  return rootFiles?.pickImportPhotos?.() ?? Promise.resolve([]);
}

export function stageImport(rootId: string, token: string, staged: string): Promise<StagedFile> {
  return rootFiles?.stageImport(rootId, token, staged) ?? Promise.resolve({ status: 'unavailable' });
}

export function stageZip(rootId: string, staged: string, inputs: readonly ZipInput[]): Promise<StagedFile> {
  return rootFiles?.stageZip?.(rootId, staged, inputs) ?? Promise.resolve({ status: 'unavailable' });
}

export function stageZipExtraction(rootId: string, source: string, identity: string, staged: string, retainCopy: boolean): Promise<StagedFile> {
  return rootFiles?.stageZipExtraction?.(rootId, source, identity, staged, retainCopy) ?? Promise.resolve({ status: 'unavailable' });
}

export function stageRarExtraction(rootId: string, inputs: readonly RarInput[], staged: string): Promise<StagedFile> {
  return rootFiles?.stageRarExtraction?.(rootId, inputs, staged) ?? Promise.resolve({ status: 'unavailable' });
}

export function rarHeaders(rootId: string, inputs: readonly RarInput[]): Promise<Record<string, RarHeader>> {
  return rootFiles?.rarHeaders?.(rootId, inputs) ?? Promise.resolve({});
}

export function cancelArchive() { rootFiles?.cancelArchive?.(); }
export function watchArchiveProgress(listener: (event: ArchiveProgress) => void) {
  return rootFiles?.addListener('onArchiveProgress', listener);
}

export function sameImportedBytes(rootId: string, staged: string, fingerprint: string, candidate: string, candidateId: string) {
  return rootFiles?.sameImportedBytes?.(rootId, staged, fingerprint, candidate, candidateId)
    ?? Promise.reject(new Error('The native file module is unavailable'));
}

export function discardStagedImport(rootId: string, staged: string, fingerprint: string) {
  return rootFiles?.discardStagedImport?.(rootId, staged, fingerprint) ?? Promise.resolve(false);
}

export function cancelImport() { rootFiles?.cancelImport(); }
export function releaseImportSources() { rootFiles?.releaseImportSources(); }
export function removeImportedOriginal(rootId: string, token: string, path: string, identity: string, digest: string) {
  return rootFiles?.removeImportedOriginal?.(rootId, token, path, identity, digest) ?? Promise.resolve(false);
}
export function watchImportProgress(listener: (event: ImportProgress) => void) {
  return rootFiles?.addListener('onImportProgress', listener);
}

export function descendantAccessibilityLabel(language: string) {
  return rootFiles?.descendantAccessibilityLabel?.(language);
}

const pictureMemory = (rootId: string, path: string, identity: string, video: boolean, timeMs: number,
  modifiedAt?: number | null, sizeBytes?: number | null) =>
  thumbnailIdentityMemory(JSON.stringify([rootId, path, identity, video, timeMs, modifiedAt ?? null, sizeBytes ?? null]));

/** The picture made before, without reading the file; null where the installed build cannot tell. */
export function getSavedThumbnail(rootId: string, path: string, identity: string, video: boolean, timeMs = 0,
  modifiedAt?: number | null, sizeBytes?: number | null): Promise<string | null> | null {
  const read = rootFiles?.savedThumbnail;
  if (!read || modifiedAt == null || sizeBytes == null) return null;
  return rememberedIdentity(identity, pictureMemory(rootId, path, identity, video, timeMs, modifiedAt, sizeBytes))
    .then((current) => read(rootId, path, current, video, timeMs, { modifiedAt, sizeBytes }));
}

export function getThumbnail(rootId: string, path: string, identity: string, video: boolean, timeMs = 0,
  modifiedAt?: number | null, sizeBytes?: number | null) {
  // Steps 9 to 11 measure the first request, the retry and the identity check.
  const timed = async <T>(step: number, work: () => Promise<T>) => {
    const started = performanceNow();
    const result = await work();
    traceLibraryEvent('optimizationStep', { value: step, duration: performanceNow() - started, ready: result !== null });
    return result;
  };
  let requests = 0;
  let seen: FileObservation | undefined;
  return readWithCurrentIdentity(identity,
    (current) => timed(requests++ ? 10 : 9, () => readThumbnail(rootId, path, current, video, timeMs, modifiedAt, sizeBytes)),
    () => timed(11, async () => (seen = await observeFile(rootId, path))),
    pictureMemory(rootId, path, identity, video, timeMs, modifiedAt, sizeBytes))
    .then((result) => { if (result === null) reportThumbnailRefusal(identity, seen); return result; });
}

const reportedRefusals = new Set<string>();

/** Null where the installed build cannot tell. */
export function getVideoDuration(rootId: string, path: string, identity: string,
  modifiedAt?: number | null, sizeBytes?: number | null): Promise<number | null> {
  const read = rootFiles?.videoDuration;
  if (!read) return Promise.resolve(null);
  const revision: Record<string, number> = modifiedAt != null && sizeBytes != null ? { modifiedAt, sizeBytes } : {};
  return readWithCurrentIdentity(identity, (current) => read(rootId, path, current, revision),
    () => observeFile(rootId, path),
    thumbnailIdentityMemory(JSON.stringify(['duration', rootId, path, identity, modifiedAt ?? null, sizeBytes ?? null])));
}

/** Says which part of the identity differs, never its values. Once each per launch. */
function reportThumbnailRefusal(saved: string, seen: FileObservation | undefined) {
  const stage = seen?.state !== 'present' ? 'identityUnobserved' : !seen.fingerprint ? 'identityMissing'
    : identityDifference(saved, seen.fingerprint);
  if (reportedRefusals.has(stage)) return;
  reportedRefusals.add(stage);
  reportDiagnostic('thumbnail', stage);
}

function readThumbnail(rootId: string, path: string, identity: string, video: boolean, timeMs: number,
  modifiedAt?: number | null, sizeBytes?: number | null) {
  if (rootFiles?.thumbnailWithRevision && modifiedAt != null && sizeBytes != null) {
    return rootFiles.thumbnailWithRevision(rootId, path, identity, video, timeMs, { modifiedAt, sizeBytes });
  }
  return rootFiles?.thumbnail?.(rootId, path, identity, video, timeMs) ?? Promise.resolve(null);
}

export function getCoverImage(rootId: string, path: string, identity: string, video: boolean, timeMs: number) {
  return rootFiles?.coverImage(rootId, path, identity, video, timeMs) ?? Promise.resolve(null);
}

export type RecentFolder = {
  id: string; kind: 'local' | 'smb'; label: string; used: number; active: boolean;
  server?: string; user?: string; share?: string; path?: string;
  /** A folder chosen in the Files app that turned out to be on a share. */
  network?: boolean;
};
export type SmbAnswer = { status: 'ok'; names?: string[] } | { status: 'failed'; reason: string; code: string; step?: string };

/** False on an installed app older than the managed folder screen. */
export function folderScreenAvailable() { return !!rootFiles?.folderHistory; }
export function folderHistory() { return rootFiles?.folderHistory?.() ?? Promise.resolve([]); }
export function removeRecentFolder(id: string) { return rootFiles?.removeRecentFolder?.(id) ?? Promise.resolve(false); }
const outdated: SmbAnswer = { status: 'failed', reason: 'outdated', code: '' };
export function smbShares(server: string, user: string, password: string) {
  return rootFiles?.smbShares?.(server, user, password) ?? Promise.resolve(outdated);
}
export function smbFolders(server: string, user: string, password: string, share: string, path: string) {
  return rootFiles?.smbFolders?.(server, user, password, share, path) ?? Promise.resolve(outdated);
}
export function smbCancel() { rootFiles?.smbCancel?.(); }
export function isSharedRoot(rootId: string) { return rootFiles?.isSharedRoot?.(rootId) ?? false; }
/** A share this account may only read, as the server itself says. A build that cannot ask stays read only. */
export function isReadOnlyShare(rootId: string) {
  return isSharedRoot(rootId) && !(rootFiles?.isWritableShare?.(rootId) ?? false);
}
/** The server refused the last write to this share. */
export function smbWriteDenied(rootId: string) { return rootFiles?.smbWriteDenied?.(rootId) ?? false; }
export function retireShareSources(rootId: string) {
  return rootFiles?.retireShareSources?.(rootId) ?? Promise.resolve('blocked' as const);
}
export function smbLastFailure() { return rootFiles?.smbLastFailure?.() ?? null; }

/** A share or a recent folder that could not be opened, with the reason to show. */
export class FolderFailure extends Error {
  readonly reason: string;
  readonly code: string;
  readonly step: string;
  constructor(reason: string, code: string, step = '') {
    super(`Folder could not be opened: ${reason}`);
    this.reason = reason;
    this.code = code;
    this.step = step;
  }
}

async function switched(change: () => Promise<boolean>): Promise<boolean> {
  const previousRoot = await activeRootId();
  const selected = await change();
  if (selected) {
    clearPartialDirectories();
    const currentRoot = await activeRootId();
    if (!previousRoot || !currentRoot || previousRoot !== currentRoot) clearPreviewCache();
  }
  return selected;
}

async function accepted(answer: Promise<SmbAnswer>) {
  const result = await answer;
  if (result.status === 'failed') throw new FolderFailure(result.reason, result.code, result.step);
  return true;
}

export function selectRoot(): Promise<boolean> {
  return switched(() => rootFiles?.selectRoot() ?? Promise.resolve(false));
}

export function openRecentFolder(id: string) {
  return switched(() => accepted(rootFiles?.openRecentFolder?.(id) ?? Promise.resolve(outdated)));
}

export function manageShare(server: string, user: string, password: string, share: string, path: string, remember: boolean) {
  return switched(() => accepted(rootFiles?.smbManage?.(server, user, password, share, path, remember) ?? Promise.resolve(outdated)));
}

export async function readDirectory(segments: readonly string[], request?: string): Promise<DirectoryListing> {
  const start = performanceNow();
  const listing = request && rootFiles?.readDirectoryWithProgress
    ? await rootFiles.readDirectoryWithProgress(segments, request)
    : await (rootFiles?.readDirectory(segments) ?? Promise.resolve({ status: 'unavailable' as const }));
  const elapsed = performanceNow() - start;
  const count = listing.status === 'complete' ? listing.entries.length : -1;
  reportPerformance('bridgeRoundTrip', elapsed, count);
  if (listing.status === 'complete' && listing.nativeReadMs !== undefined) {
    reportPerformance('bridgeAndQueue', Math.max(0, elapsed - listing.nativeReadMs), count);
  }
  return listing;
}

/** undefined where the installed app is older than this. */
export async function readDirectoryChanges(segments: readonly string[], known: readonly string[]) {
  const start = performanceNow();
  const listing = await rootFiles?.readDirectoryChanges?.(segments, known);
  if (listing) reportPerformance('changesRoundTrip', performanceNow() - start, known.length);
  return listing;
}

export async function activeRootId(): Promise<string | null> {
  const root = await (rootFiles?.activeRootId() ?? Promise.resolve(null));
  if (!root) { clearPartialDirectories(); clearPreviewCache(); }
  return root;
}

export function validateDirectory(rootId: string, segments: readonly string[], identity: string | null): Promise<boolean> {
  return rootFiles?.validateDirectory?.(rootId, segments, identity) ?? Promise.resolve(false);
}

export function observeFile(rootId: string, path: string): Promise<FileObservation> {
  return rootFiles?.observeFile(rootId, path) ?? Promise.resolve({ state: 'unknown' });
}

export async function moveExclusive(rootId: string, address: { source: string; destination: string; fingerprint: string }) {
  if (!rootFiles) throw new Error('The native file module is unavailable');
  try { await rootFiles.moveExclusive(rootId, address.source, address.destination, address.fingerprint); }
  finally { clearPartialDirectories(rootId); refreshPreviewCache(); }
}

export async function createFolder(rootId: string, path: string): Promise<void> {
  if (!rootFiles) throw new Error('The native file module is unavailable');
  await rootFiles.createFolder(rootId, path);
}

/** False on a build installed before saving existed; its menus leave the command out. */
export function canSaveToPhotos(): boolean {
  return !!rootFiles?.saveToPhotos;
}

export function saveToPhotos(rootId: string, item: PhotoSaveItem): Promise<PhotoSaveResult> {
  return rootFiles?.saveToPhotos?.(rootId, item.path, item.identity, item.kind === 'video') ?? Promise.resolve('failed');
}

export function openScopedMedia(
  rootId: string, path: string, identity: string | null, video: boolean, resumeMs: number, options: Record<string, string>,
): Promise<MediaResult> {
  return rootFiles?.openMedia(rootId, path, identity, video, resumeMs, options)
    ?? Promise.resolve({ status: 'unavailable' });
}
