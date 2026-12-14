import { requireOptionalNativeModule } from 'expo';

import type { ScannedEntry } from './scanPlan';

export type DirectoryListing =
  | { status: 'complete'; label: string; entries: ScannedEntry[] }
  | { status: 'unselected' | 'needs_access' | 'incomplete' | 'unavailable' };

type RootFilesModule = {
  selectRoot: () => Promise<boolean>;
  readDirectory: (segments: readonly string[]) => Promise<DirectoryListing>;
};

const rootFiles = requireOptionalNativeModule<RootFilesModule>('TidyinFiles');

export function selectRoot(): Promise<boolean> {
  return rootFiles?.selectRoot() ?? Promise.resolve(false);
}

export function readDirectory(segments: readonly string[]): Promise<DirectoryListing> {
  return rootFiles?.readDirectory(segments) ?? Promise.resolve({ status: 'unavailable' });
}
