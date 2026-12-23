import type { LibraryMedia } from './openLibraryMedia';

type SavedRow = { relative_path: string; provider_id: string | null; kind?: string };

/** What the viewer can swipe through from a saved list, in the order it is shown.
 * History rows carry no kind: only videos are recorded there. */
export function listPlaylist(rows: readonly SavedRow[]): LibraryMedia[] {
  return rows.flatMap(({ relative_path: path, provider_id: identity, kind = 'video' }) =>
    kind === 'photo' || kind === 'video' ? [{ path, identity, kind }] : []);
}
