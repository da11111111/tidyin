/** Why a photo or video did not open, as the words shown to the user. */
export type OpenFailure = {
  key: 'mediaUnsupported' | 'mediaUnreadable' | 'mediaMissing' | 'mediaBusy' | 'mediaUnavailable';
  detail?: string;
};

type Unavailable = { reason?: string; detail?: string };
type Observed = { state: string };

/** Formats the iPhone cannot read whatever is inside. */
const unsupportedContainers = ['mkv', 'webm', 'avi', 'wmv', 'flv'];

/** The viewer of a newer build says why. Older builds only say it failed, so the file is looked at. */
export async function describeOpenFailure(
  result: Unavailable, path: string, observe: () => Promise<Observed>,
): Promise<OpenFailure> {
  if (result.reason === 'unsupported') return { key: 'mediaUnsupported', detail: result.detail };
  if (result.reason === 'unreadable') return { key: 'mediaUnreadable' };
  if (result.reason === 'busy') return { key: 'mediaBusy' };
  const { state } = await observe().catch(() => ({ state: 'unknown' }));
  if (state === 'absent') return { key: 'mediaMissing' };
  if (state !== 'present') return { key: 'mediaUnreadable' };
  const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return unsupportedContainers.includes(extension)
    ? { key: 'mediaUnsupported', detail: extension } : { key: 'mediaUnavailable' };
}

export function failureText(text: Record<OpenFailure['key'], string>, failure?: OpenFailure): string {
  if (!failure) return text.mediaUnavailable;
  return failure.detail ? `${text[failure.key]} (${failure.detail})` : text[failure.key];
}
