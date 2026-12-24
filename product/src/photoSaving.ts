/** What the device said about one file. */
export type PhotoSaveResult = 'saved' | 'denied' | 'unsupported' | 'noSpace' | 'unreadable' | 'failed';
export type PhotoSaveItem = { path: string; identity: string | null; kind: 'photo' | 'video' };

type Labels = Record<'photoSaved' | 'photoSavedSome' | 'photoSaveDenied' | 'photoSaveUnsupported'
  | 'photoSaveNoSpace' | 'photoSaveUnreadable' | 'photoSaveFailed', string>;

export function photoSaveReason(text: Labels, result: PhotoSaveResult): string {
  return { saved: text.photoSaved, denied: text.photoSaveDenied, unsupported: text.photoSaveUnsupported,
    noSpace: text.photoSaveNoSpace, unreadable: text.photoSaveUnreadable, failed: text.photoSaveFailed }[result];
}

/** The viewer saves on its own, so it is handed every word it may have to show. */
export function viewerSaveOptions(text: Labels & Record<'saveToPhotos' | 'photoSaving', string>): Record<string, string> {
  const results: PhotoSaveResult[] = ['saved', 'denied', 'unsupported', 'noSpace', 'unreadable', 'failed'];
  return {
    saveTitle: text.saveToPhotos, savingMessage: text.photoSaving,
    ...Object.fromEntries(results.map((result) => ['saveResult.' + result, photoSaveReason(text, result)])),
  };
}

let saving = false;

/**
 * Saves one after another and returns the message to show, or null while an earlier save is still running.
 * A refused permission or a full device ends it: the rest would fail the same way.
 */
export async function saveItemsToPhotos(
  items: readonly PhotoSaveItem[],
  save: (item: PhotoSaveItem) => Promise<PhotoSaveResult>,
  text: Labels,
): Promise<string | null> {
  if (saving || !items.length) return null;
  saving = true;
  try {
    let saved = 0;
    let problem: PhotoSaveResult = 'saved';
    for (const item of items) {
      const result = await save(item);
      if (result === 'saved') saved += 1;
      else problem = result;
      if (result === 'denied' || result === 'noSpace') break;
    }
    if (saved === items.length) return text.photoSaved;
    if (items.length === 1) return photoSaveReason(text, problem);
    return text.photoSavedSome.replace('{total}', String(items.length)).replace('{saved}', String(saved))
      .replace('{reason}', photoSaveReason(text, problem));
  } finally {
    saving = false;
  }
}
