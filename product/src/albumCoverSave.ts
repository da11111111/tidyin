import { reportDiagnostic, reportException } from './diagnostics.ts';

/** Keep image generation and database failures distinguishable in device logs. */
export async function persistAlbumCover(
  readImage: () => Promise<string | null>,
  saveImage: (jpeg: string) => Promise<boolean>,
): Promise<'saved' | 'imageUnavailable' | 'saveFailed'> {
  let jpeg: string | null;
  try {
    jpeg = await readImage();
  } catch (error) {
    reportException('albumCover', 'readImage', error);
    return 'imageUnavailable';
  }
  if (!jpeg) {
    reportDiagnostic('albumCover', 'imageUnavailable');
    return 'imageUnavailable';
  }
  try {
    if (await saveImage(jpeg)) {
      reportDiagnostic('albumCover', 'saved');
      return 'saved';
    }
    reportDiagnostic('albumCover', 'indexRejected');
  } catch (error) {
    reportException('albumCover', 'writeDatabase', error);
  }
  return 'saveFailed';
}
