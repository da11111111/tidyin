import { observeFile } from './rootFiles';

/** Nothing is left at either path. The source is asked first: a rename that is still running
 * moves the file from there to the destination, so it cannot be missed by both. A share that
 * cannot be asked answers "unknown", which is not gone. */
export async function goneFromBoth(rootId: string, source: string, destination: string) {
  return (await observeFile(rootId, source)).state === 'absent'
    && (await observeFile(rootId, destination)).state === 'absent';
}
