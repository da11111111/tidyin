import type { TrashRow } from './trashTypes.ts';
import { trashRetentionMs } from './trashPlan.ts';

export function trashDaysRemaining(elapsedMs: number) {
  if (!Number.isFinite(elapsedMs)) return 0;
  return Math.min(7, Math.max(0, Math.ceil((trashRetentionMs - elapsedMs) / 86_400_000)));
}

export type TrashMediaMember = { relative_path: string; provider_id: string | null; kind: 'photo' | 'video' };

/** Resolve only an indexed member of this trash entry into its private location. */
export function trashPreviewSource(
  item: Pick<TrashRow, 'kind' | 'original_locator' | 'trash_locator' | 'fingerprint' | 'state'>,
  member?: TrashMediaMember | null,
) {
  if (item.state !== 'held' || !/^\.tidyin-(?:app)?trash-[a-f0-9]{32}\//.test(item.trash_locator)) return null;
  const parts = item.trash_locator.split('/');
  if (parts.length !== 2 || !parts[1] || parts[1] === '.' || parts[1] === '..' || !item.fingerprint) return null;
  if (item.kind === 'photo' || item.kind === 'video') {
    return { path: item.trash_locator, identity: item.fingerprint, kind: item.kind };
  }
  if (item.kind !== 'folder' || !member?.provider_id || !member.relative_path.startsWith(item.original_locator + '/')) return null;
  const suffix = member.relative_path.slice(item.original_locator.length + 1);
  if (suffix.split('/').some((segment) => !segment || segment === '.' || segment === '..' || segment.includes('\0'))) return null;
  return { path: item.trash_locator + '/' + suffix, identity: member.provider_id, kind: member.kind };
}
