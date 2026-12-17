import { requireOptionalNativeModule } from 'expo';

import type { ScannedEntry } from './scanPlan';
import type { FileObservation } from './moveRecovery';

export type DirectoryListing =
  | { status: 'complete'; label: string; rootId: string; entries: ScannedEntry[]; availableBytes?: number }
  | { status: 'unselected' | 'needs_access' | 'incomplete' | 'unavailable' };

type RootFilesModule = {
  pickImportFiles: () => Promise<PickedFile[]>;
  pickImportPhotos: () => Promise<PickedFile[]>;
  stageImport: (rootId: string, token: string, staged: string) => Promise<StagedFile>;
  sameImportedBytes: (rootId: string, staged: string, fingerprint: string, candidate: string, candidateId: string) => Promise<boolean>;
  discardStagedImport: (rootId: string, staged: string, fingerprint: string) => Promise<boolean>;
  cancelImport: () => void;
  releaseImportSources: () => void;
  addListener: (event: 'onImportProgress', listener: (event: ImportProgress) => void) => { remove(): void };
  descendantAccessibilityLabel: (language: string) => string | null;
  selectRoot: () => Promise<boolean>;
  readDirectory: (segments: readonly string[]) => Promise<DirectoryListing>;
  activeRootId: () => Promise<string | null>;
  thumbnail: (rootId: string, path: string, identity: string, video: boolean, timeMs: number) => Promise<string | null>;
  coverImage: (rootId: string, path: string, identity: string, video: boolean, timeMs: number) => Promise<string | null>;
  observeFile: (rootId: string, path: string) => Promise<FileObservation>;
  moveExclusive: (rootId: string, source: string, destination: string, fingerprint: string) => Promise<void>;
  createFolder: (rootId: string, path: string) => Promise<void>;
  openMedia: (
    rootId: string, path: string, identity: string | null, video: boolean, resumeMs: number, options: Record<string, string>,
  ) => Promise<MediaResult>;
};

type MediaResult =
  | { status: 'unavailable' }
  | { status: 'closed'; positionMs?: number; durationMs?: number; completed?: boolean;
      action?: 'previous' | 'next' | 'advance' | 'favorite' | 'cover' };

const rootFiles = requireOptionalNativeModule<RootFilesModule>('TidyinFiles');

export type PickedFile = { id: string; name: string };
type StagedFile = { status: 'verified'; fingerprint: string; sha256: string; bytes: number }
  | { status: 'cancelled' | 'capacity' | 'unavailable' };
type ImportProgress = { id: string; copied: number; total: number };

export function pickImportFiles() {
  return rootFiles?.pickImportFiles?.() ?? Promise.resolve([]);
}

export function pickImportPhotos() {
  return rootFiles?.pickImportPhotos?.() ?? Promise.resolve([]);
}

export function stageImport(rootId: string, token: string, staged: string): Promise<StagedFile> {
  return rootFiles?.stageImport(rootId, token, staged) ?? Promise.resolve({ status: 'unavailable' });
}

export function sameImportedBytes(rootId: string, staged: string, fingerprint: string, candidate: string, candidateId: string) {
  return rootFiles?.sameImportedBytes?.(rootId, staged, fingerprint, candidate, candidateId) ?? Promise.resolve(false);
}

export function discardStagedImport(rootId: string, staged: string, fingerprint: string) {
  return rootFiles?.discardStagedImport?.(rootId, staged, fingerprint) ?? Promise.resolve(false);
}

export function cancelImport() { rootFiles?.cancelImport(); }
export function releaseImportSources() { rootFiles?.releaseImportSources(); }
export function watchImportProgress(listener: (event: ImportProgress) => void) {
  return rootFiles?.addListener('onImportProgress', listener);
}

export function descendantAccessibilityLabel(language: string) {
  return rootFiles?.descendantAccessibilityLabel?.(language);
}

export function getThumbnail(rootId: string, path: string, identity: string, video: boolean, timeMs = 0) {
  return rootFiles?.thumbnail?.(rootId, path, identity, video, timeMs) ?? Promise.resolve(null);
}

export function getCoverImage(rootId: string, path: string, identity: string, video: boolean, timeMs: number) {
  return rootFiles?.coverImage(rootId, path, identity, video, timeMs) ?? Promise.resolve(null);
}

export function selectRoot(): Promise<boolean> {
  return rootFiles?.selectRoot() ?? Promise.resolve(false);
}

export function readDirectory(segments: readonly string[]): Promise<DirectoryListing> {
  return rootFiles?.readDirectory(segments) ?? Promise.resolve({ status: 'unavailable' });
}

export function activeRootId(): Promise<string | null> {
  return rootFiles?.activeRootId() ?? Promise.resolve(null);
}

export function observeFile(rootId: string, path: string): Promise<FileObservation> {
  return rootFiles?.observeFile(rootId, path) ?? Promise.resolve({ state: 'unknown' });
}

export async function moveExclusive(rootId: string, address: { source: string; destination: string; fingerprint: string }) {
  if (!rootFiles) throw new Error('The native file module is unavailable');
  await rootFiles.moveExclusive(rootId, address.source, address.destination, address.fingerprint);
}

export async function createFolder(rootId: string, path: string): Promise<void> {
  if (!rootFiles) throw new Error('The native file module is unavailable');
  await rootFiles.createFolder(rootId, path);
}

export function openScopedMedia(
  rootId: string, path: string, identity: string | null, video: boolean, resumeMs: number, options: Record<string, string>,
): Promise<MediaResult> {
  return rootFiles?.openMedia(rootId, path, identity, video, resumeMs, options)
    ?? Promise.resolve({ status: 'unavailable' });
}
