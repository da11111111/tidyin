import { requireOptionalNativeModule } from 'expo';

import type { ScannedEntry } from './scanPlan';
import type { FileObservation } from './moveRecovery';

export type DirectoryListing =
  | { status: 'complete'; label: string; rootId: string; entries: ScannedEntry[] }
  | { status: 'unselected' | 'needs_access' | 'incomplete' | 'unavailable' };

type RootFilesModule = {
  selectRoot: () => Promise<boolean>;
  readDirectory: (segments: readonly string[]) => Promise<DirectoryListing>;
  activeRootId: () => Promise<string | null>;
  observeFile: (rootId: string, path: string) => Promise<FileObservation>;
  moveExclusive: (rootId: string, source: string, destination: string, fingerprint: string) => Promise<void>;
  createFolder: (rootId: string, path: string) => Promise<void>;
  openMedia: (
    rootId: string, path: string, identity: string | null, video: boolean, resumeMs: number, dismissTitle: string,
  ) => Promise<MediaResult>;
};

type MediaResult =
  | { status: 'unavailable' }
  | { status: 'closed'; positionMs?: number; durationMs?: number; completed?: boolean };

const rootFiles = requireOptionalNativeModule<RootFilesModule>('TidyinFiles');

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
  rootId: string, path: string, identity: string | null, video: boolean, resumeMs: number, dismissTitle: string,
): Promise<MediaResult> {
  return rootFiles?.openMedia(rootId, path, identity, video, resumeMs, dismissTitle)
    ?? Promise.resolve({ status: 'unavailable' });
}
