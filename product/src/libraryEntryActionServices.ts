import type { SQLiteDatabase } from 'expo-sqlite';

import { persistAlbumCover } from './albumCoverSave';
import { reportDiagnostic, reportException } from './diagnostics';
import type { LibraryEntryActionServices } from './libraryEntryActions';
import { favoriteIndexedEntry, saveVerifiedAlbumCover } from './mediaIndex';
import { selectionPath } from './moveSelection';
import { openLibraryMedia } from './openLibraryMedia';
import { canSaveToPhotos, getCoverImage, observeFile, saveToPhotos } from './rootFiles';

// Bind the concrete database and file provider once at the screen boundary.
export function createLibraryEntryActionServices(db: SQLiteDatabase): LibraryEntryActionServices {
  return {
    favorite: (target, timestamp) => favoriteIndexedEntry(db, target.rootId, selectionPath(target), target.expectedIdentity, timestamp),
    saveCover: ({ rootId, rootLabel, path, identity, kind, frameMs }) => persistAlbumCover(
      () => getCoverImage(rootId, path, identity, kind === 'video', frameMs ?? 0),
      (jpeg) => saveVerifiedAlbumCover(db, rootId, path, identity, kind, jpeg, frameMs, observeFile, rootLabel),
    ),
    openMedia: (source, entries) => openLibraryMedia(db, source, entries),
    ...(canSaveToPhotos() ? { saveToPhotos } : {}),
    reportDiagnostic,
    reportException,
  };
}
