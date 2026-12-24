import type { SFSymbol } from 'expo-symbols';
import { directoryBackgroundRefresh } from './directoryBackgroundRefresh.ts';

import type { useLabels } from './labels';
import type { MoveSelection } from './moveSelection';
import type { LibraryMedia, LibraryMediaSession, LibraryMediaSource } from './openLibraryMedia';
import type { DirectoryListing } from './rootFiles';
import type { ScannedEntry } from './scanPlan';
import type { LibraryMatch } from './searchLibrary';
import type { ZipSelection } from './zipSelection';
import { failureText, type OpenFailure } from './openFailure.ts';
import { saveItemsToPhotos, viewerSaveOptions, type PhotoSaveItem, type PhotoSaveResult } from './photoSaving.ts';

export type LibraryEntryItem = ScannedEntry | LibraryMatch;
export type LibraryMenuAction = {
  id: 'select' | 'rename' | 'move' | 'extract' | 'compress' | 'favorite' | 'cover' | 'save' | 'delete'
    | 'unfavorite' | 'removeHistory' | 'openFolder';
  title: string; symbol: SFSymbol; destructive?: boolean; disabled?: boolean;
};

export type LibraryEntryActionServices = {
  favorite: (target: ZipSelection, timestamp: number) => Promise<boolean>;
  saveCover: (source: {
    rootId: string; rootLabel: string; path: string; identity: string;
    kind: 'photo' | 'video'; frameMs: number | null;
  }) => Promise<'saved' | 'imageUnavailable' | 'saveFailed'>;
  openMedia: (source: LibraryMediaSource, entries: readonly LibraryMedia[]) => Promise<boolean>;
  /** Absent on a build that cannot save to Photos. */
  saveToPhotos?: (rootId: string, item: PhotoSaveItem) => Promise<PhotoSaveResult>;
  reportException: (operation: string, stage: string, error: unknown) => void;
  reportDiagnostic: (operation: string, stage: string) => void;
};

// Commands and shared state supplied by the library screen. File and database
// operations are provided separately through LibraryEntryActionServices.
export type LibraryEntryActionsContext = {
  entryActionServices: LibraryEntryActionServices;
  path: readonly string[];
  listing: DirectoryListing;
  files: readonly LibraryEntryItem[];
  text: Pick<ReturnType<typeof useLabels>,
    'selectItem' | 'rename' | 'move' | 'extract' | 'compress' | 'addFavorite' | 'setCover' | 'delete'
    | 'favoriteAdded' | 'renameBlocked' | 'saveError' | 'mediaUnavailable' | 'coverSaved'
    | 'mediaUnsupported' | 'mediaUnreadable' | 'mediaMissing' | 'mediaBusy'
    | 'closeViewer' | 'speed' | 'cancel'
    | 'saveToPhotos' | 'photoSaving' | 'photoSaved' | 'photoSavedSome' | 'photoSaveDenied' | 'photoSaveUnsupported'
    | 'photoSaveNoSpace' | 'photoSaveUnreadable' | 'photoSaveFailed'>;
  selection: (item: LibraryEntryItem) => ZipSelection | null;
  /** A share the app connects to itself cannot be changed yet. */
  readOnly?: boolean;
  setFilter: (value: 'all') => void;
  setMoving: (value: readonly MoveSelection[]) => void;
  setNotice: (value: string) => void;
  requestRename: (item: LibraryEntryItem) => void;
  requestExtract: (item: LibraryEntryItem) => void;
  requestTrash: (entries: readonly ZipSelection[]) => void;
  requestZip: (items?: readonly ZipSelection[] | null) => void;
  toggleSelection: (item: LibraryEntryItem) => void;
  inFlight: { current: boolean };
  rememberMedia: (session: LibraryMediaSession) => void;
  beginMediaReturn: () => void;
};

export function createLibraryEntryActions(item: LibraryEntryItem, context: LibraryEntryActionsContext) {
  const { entryActionServices: services, path, listing, files, text, selection, setFilter, setMoving,
    setNotice, requestRename, requestExtract, requestTrash, requestZip, toggleSelection, inFlight,
    rememberMedia, beginMediaReturn, readOnly } = context;
  const parent = 'parentPath' in item ? item.parentPath : path;
  const address = [...parent, item.name].join('/');
  const mediaKind = item.kind === 'photo' || item.kind === 'video' ? item.kind : null;
  const known = selection(item) !== null;
  const canEdit = known && !readOnly;
  const canShowCover = !!mediaKind && parent.length > 0;
  const canFavorite = item.kind === 'folder' || item.kind === 'photo' || item.kind === 'video';
  const canExtract = item.kind === 'archive' && /\.(zip|rar|[r-z]\d{2})$/i.test(item.name);

  const beginMove = () => {
    directoryBackgroundRefresh.cancel();
    setFilter('all');
    const source = selection(item);
    if (source) setMoving([source]);
  };
  const favorite = (timestamp: number) => {
    const target = selection(item);
    if (!target) return;
    directoryBackgroundRefresh.cancel();
    void services.favorite(target, timestamp)
      .then((saved) => setNotice(saved ? text.favoriteAdded : text.renameBlocked))
      .catch((error) => { services.reportException('index', 'favorite', error); setNotice(text.saveError); });
  };
  const setCover = (frameMs: number | null) => {
    if (!canShowCover || listing.status !== 'complete' || !item.stableIdentity || !mediaKind) {
      services.reportDiagnostic('albumCover', 'sourceUnavailable');
      setNotice(text.mediaUnavailable);
      return;
    }
    const rootId = listing.rootId;
    directoryBackgroundRefresh.cancel();
    const rootLabel = listing.label;
    const identity = item.stableIdentity;
    setNotice('');
    void (async () => {
      const result = await services.saveCover({ rootId, rootLabel, path: address, identity, kind: mediaKind, frameMs });
      setNotice(result === 'saved' ? text.coverSaved : result === 'saveFailed' ? text.saveError : text.mediaUnavailable);
    })().catch((error) => { services.reportException('index', 'saveCover', error); setNotice(text.saveError); });
  };
  const playMedia = (forCover = false) => {
    if (forCover && !item.stableIdentity) {
      services.reportDiagnostic('albumCover', 'sourceUnavailable');
      setNotice(text.mediaUnavailable);
      return;
    }
    if (!mediaKind || listing.status !== 'complete' || inFlight.current) return;
    directoryBackgroundRefresh.cancel();
    const rootId = listing.rootId;
    inFlight.current = true;
    setNotice('');
    const playlist = files.flatMap((entry): LibraryMedia[] => {
      if (entry.kind !== 'photo' && entry.kind !== 'video') return [];
      const entryParent = 'parentPath' in entry ? entry.parentPath : path;
      return [{ path: [...entryParent, entry.name].join('/'), identity: entry.stableIdentity, kind: entry.kind }];
    });
    const source: LibraryMediaSource = {
      rootId, rootLabel: listing.label, path: address, identity: item.stableIdentity,
      kind: mediaKind, dismissTitle: text.closeViewer, speedTitle: text.speed,
      favoriteTitle: text.addFavorite, coverTitle: canShowCover ? text.setCover : undefined,
      cancelTitle: text.cancel,
      ...(services.saveToPhotos ? { saveOptions: viewerSaveOptions(text) } : {}),
      ...(forCover ? { autoPlay: true } : {}),
      onCoverSaved: () => setNotice(text.coverSaved),
      unsupportedMessage: text.mediaUnsupported, unreadableMessage: text.mediaUnreadable,
    };
    let failure: OpenFailure | undefined;
    void services.openMedia({ ...source, onFailure: (why) => { failure = why; }, onViewed: (current) => {
      rememberMedia({ source: { ...source, ...current }, entries: playlist });
    } }, playlist).then((opened) => {
      if (opened) beginMediaReturn();
      if (!opened) setNotice(failureText(text, failure));
    }).catch((error) => { services.reportException('index', forCover ? 'coverPlayback' : 'playback', error); setNotice(text.mediaUnavailable); })
      .finally(() => { inFlight.current = false; });
  };

  const saveMedia = () => {
    const save = services.saveToPhotos;
    if (!save || !mediaKind || listing.status !== 'complete') return;
    const rootId = listing.rootId;
    setNotice(text.photoSaving);
    // Only reads, so the file at this address is what gets saved, as when swiping in the viewer.
    void saveItemsToPhotos([{ path: address, identity: null, kind: mediaKind }], (each) => save(rootId, each), text)
      .then((message) => { if (message) setNotice(message); })
      .catch((error) => { services.reportException('photoSave', 'save', error); setNotice(text.photoSaveFailed); });
  };

  const actions: LibraryMenuAction[] = [
    { id: 'select', title: text.selectItem, symbol: 'checkmark.circle', disabled: !canEdit },
    { id: 'rename', title: text.rename, symbol: 'pencil', disabled: !canEdit },
    { id: 'move', title: text.move, symbol: 'folder', disabled: !canEdit },
    ...(canExtract ? [{ id: 'extract' as const, title: text.extract, symbol: 'archivebox' as const, disabled: !known }] : []),
    ...(canFavorite ? [{ id: 'compress' as const, title: text.compress, symbol: 'archivebox' as const, disabled: !known }] : []),
    ...(canFavorite ? [{ id: 'favorite' as const, title: text.addFavorite, symbol: 'star' as const, disabled: !known }] : []),
    ...(canShowCover ? [{ id: 'cover' as const, title: text.setCover, symbol: 'photo' as const }] : []),
    ...(mediaKind && services.saveToPhotos ? [{ id: 'save' as const, title: text.saveToPhotos, symbol: 'square.and.arrow.down' as const, disabled: !known }] : []),
    { id: 'delete', title: text.delete, symbol: 'trash', destructive: true, disabled: !canEdit },
  ];

  const executeAction = (id: LibraryMenuAction['id'], timestamp?: number) => {
    const action = actions.find((candidate) => candidate.id === id);
    if (!action || action.disabled) return;
    if (id === 'select') toggleSelection(item);
    else if (id === 'rename') requestRename(item);
    else if (id === 'move') beginMove();
    else if (id === 'extract') requestExtract(item);
    else if (id === 'compress') {
      const target = selection(item);
      if (target) requestZip([target]);
    } else if (id === 'favorite' && timestamp !== undefined) favorite(timestamp);
    else if (id === 'cover') {
      if (mediaKind === 'photo') setCover(null);
      else playMedia(true);
    } else if (id === 'save') saveMedia();
    else if (id === 'delete') {
      const target = selection(item);
      if (target) requestTrash([target]);
    }
  };
  return { canEdit, canShowCover, actions, executeAction, beginMove, playMedia };
}
