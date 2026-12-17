import { selectionPath, type MoveSelection } from './moveSelection.ts';

export const trashRetentionMs = 7 * 24 * 60 * 60 * 1000;

type TrashSelection = MoveSelection & { kind: 'folder' | 'photo' | 'video' | 'archive' | 'other' };

function validSegment(segment: string) {
  return segment !== '' && segment !== '.' && segment !== '..' && !segment.includes('/') && !segment.includes('\0');
}

export function planTrashSelection(items: readonly TrashSelection[]) {
  const rootId = items[0]?.rootId;
  if (!rootId) return null;
  const indexed = new Map<string, TrashSelection>();
  for (const item of items) {
    if (item.rootId !== rootId || !item.expectedIdentity || ![...item.path, item.name].every(validSegment)) return null;
    const path = selectionPath(item);
    const previous = indexed.get(path);
    if (previous && (previous.expectedIdentity !== item.expectedIdentity || previous.kind !== item.kind)) return null;
    indexed.set(path, item);
  }
  return {
    rootId,
    items: [...indexed].flatMap(([originalPath, item]) => {
      if (item.path.some((_, index) => indexed.get(item.path.slice(0, index + 1).join('/'))?.kind === 'folder')) return [];
      return [{ ...item, originalPath }];
    }),
  };
}

export function planRestoreName(originalName: string, kind: TrashSelection['kind'], occupied: readonly string[]) {
  if (!validSegment(originalName)) return null;
  const normalize = (name: string) => name.normalize('NFC').toLowerCase();
  const unavailable = new Set(occupied.map(normalize));
  if (!unavailable.has(normalize(originalName))) return originalName;
  const dot = kind === 'folder' ? -1 : originalName.lastIndexOf('.');
  const stem = dot > 0 ? originalName.slice(0, dot) : originalName;
  const extension = dot > 0 ? originalName.slice(dot) : '';
  for (let suffix = 1; suffix <= unavailable.size; suffix++) {
    const name = `${stem} (${suffix})${extension}`;
    if (!unavailable.has(normalize(name))) return name;
  }
  return null;
}

export type TrashClock = { wallMs: number; uptimeMs: number };

/** Clock jumps and reboots cannot shorten retention. The caller may accumulate
 * separately verified elapsed intervals across launches.
 */
export function retainedElapsed(since: TrashClock, now: TrashClock) {
  const monotonic = now.uptimeMs - since.uptimeMs;
  const wall = now.wallMs - since.wallMs;
  if (!Number.isFinite(wall) || !Number.isFinite(monotonic) || wall < 0 || monotonic < 0
      || Math.abs(wall - monotonic) > 60_000) return 0;
  return Math.min(wall, monotonic);
}

export async function processExpiredTrash(
  entries: readonly { id: string }[], shouldContinue: () => boolean, purge: (id: string) => Promise<boolean>,
) {
  let complete = true;
  for (const entry of entries) {
    if (!shouldContinue()) return false;
    if (!await purge(entry.id)) complete = false;
  }
  return complete;
}
