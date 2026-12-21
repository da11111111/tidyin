import type { SQLiteDatabase } from 'expo-sqlite';
import type { useTheme } from 'expo-router/react-navigation';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { useCallback, useEffect, useId, useRef, useState, type ElementRef } from 'react';
import { Platform, Pressable, Text, View, type HostInstance } from 'react-native';

import { useLibraryContextOverlay } from './LibraryContextOverlay';
import { LibraryPreviewView, useLibraryPreview } from './LibraryPreview';
import { contextLongPressDelay, contextPreviewPlacement, type ContextRect } from './contextMenuLayout';
import { animateContextPreview, createContextPreviewAnimation, setContextPreviewDestination } from './contextPreviewAnimation';
import { createContextPreviewTimeline } from './contextPreviewTimeline';
import { reportDiagnostic, reportException } from './diagnostics';
import { persistAlbumCover } from './albumCoverSave';
import type { useLabels } from './labels';
import { libraryStyles as styles } from './libraryStyles';
import { favoriteIndexedEntry, saveVerifiedAlbumCover } from './mediaIndex';
import { selectionPath, type MoveSelection } from './moveSelection';
import { openLibraryMedia, type LibraryMedia, type LibraryMediaSession, type LibraryMediaSource } from './openLibraryMedia';
import { getCoverImage, observeFile, type DirectoryListing } from './rootFiles';
import type { ScannedEntry } from './scanPlan';
import type { LibraryMatch } from './searchLibrary';
import type { ZipSelection } from './zipSelection';

const aspectRatios = { 1: undefined, 2: 1.82, 3: 1.48, 4: 1 };
type Entry = ScannedEntry | LibraryMatch;
type LibraryEntryContext = {
  db: SQLiteDatabase;
  path: readonly string[];
  expand: boolean;
  moving: readonly MoveSelection[] | null;
  selected: readonly ZipSelection[] | null;
  loading: boolean;
  listing: DirectoryListing;
  files: readonly Entry[];
  currentColumns: 1 | 2 | 3 | 4;
  colors: ReturnType<typeof useTheme>['colors'];
  dark: boolean;
  reduceMotion: boolean;
  width: number;
  windowHeight: number;
  listViewportRef: { current: HostInstance | null };
  listGeometryRevision: { current: number };
  previewIndex: number;
  previewVisible: boolean;
  previewActive: boolean;
  setPreviewLayer: (index: number, active: boolean) => void;
  setContextMenuOpen: (owner: symbol, open: boolean) => void;
  text: ReturnType<typeof useLabels>;
  selection: (item: Entry) => ZipSelection | null;
  setFilter: (value: 'all') => void;
  setMoving: (value: readonly MoveSelection[]) => void;
  setNotice: (value: string) => void;
  requestRename: (item: Entry) => void;
  requestExtract: (item: Entry) => void;
  requestTrash: (entries: readonly ZipSelection[]) => void;
  requestZip: (items?: readonly ZipSelection[] | null) => void;
  toggleSelection: (item: Entry) => void;
  inFlight: { current: boolean };
  rememberMedia: (session: LibraryMediaSession) => void;
  beginMediaReturn: () => void;
  thumbnailDisplayed: () => void;
  measurementVersion: number;
  load: (path: readonly string[], selecting?: boolean) => Promise<void>;
};

type MenuAction = { id: 'select' | 'rename' | 'move' | 'extract' | 'compress' | 'favorite' | 'cover' | 'delete';
  title: string; symbol: SFSymbol; destructive?: boolean; disabled?: boolean };

export function LibraryEntry({ item, ctx }: { item: Entry; ctx: LibraryEntryContext }) {
  const [menuOwner] = useState(() => Symbol('library-context-menu'));
  const overlayId = useId();
  const overlay = useLibraryContextOverlay();
  const pressedGeometry = useRef<{ target: ElementRef<typeof View>; rect: ContextRect; viewport: ContextRect;
    revision: number; width: number; height: number } | null>(null);
  const pressStartedAt = useRef<number | null>(null);
  const [previewTimeline] = useState(() => createContextPreviewTimeline({
    now: () => performance.now(),
    set: (callback, delay) => setTimeout(callback, delay),
    clear: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
  }));
  const previewStarted = useRef(false);
  const overlayPrepared = useRef(false);
  const overlayReady = useRef(false);
  const animationVersion = useRef(0);
  const cancelPreviewTimer = useCallback(() => previewTimeline.cancel(), [previewTimeline]);
  const menuVersion = useRef(0);
  const pressVersion = useRef(0);
  const longPressActivated = useRef(false);
  const [previewValues] = useState(createContextPreviewAnimation);
  const entryRef = useRef<ElementRef<typeof View>>(null);
  const { db, path, expand, moving, selected, loading, listing, files, currentColumns, colors, dark, reduceMotion,
    width, windowHeight, listViewportRef, listGeometryRevision, previewIndex, previewVisible, previewActive, setPreviewLayer, setContextMenuOpen, text, selection, setFilter, setMoving, setNotice,
    requestRename, requestExtract, requestTrash, requestZip, toggleSelection, inFlight: inFlightRef, load,
    rememberMedia, beginMediaReturn, thumbnailDisplayed, measurementVersion } = ctx;
  const menuLocked = useRef(false);
  const setOwnMenuLock = useCallback((open: boolean) => {
    if (menuLocked.current === open) return;
    menuLocked.current = open;
    setContextMenuOpen(menuOwner, open);
  }, [menuOwner, setContextMenuOpen]);
  const resetOverlay = useCallback(() => {
    cancelPreviewTimer();
    ++pressVersion.current;
    ++menuVersion.current;
    ++animationVersion.current;
    pressedGeometry.current = null;
    pressStartedAt.current = null;
    previewStarted.current = false;
    overlayPrepared.current = false;
    overlayReady.current = false;
    longPressActivated.current = false;
    previewValues.progress.stopAnimation();
    previewValues.progress.setValue(0);
    overlay.dismiss(overlayId);
    setOwnMenuLock(false);
    setPreviewLayer(previewIndex, false);
  }, [cancelPreviewTimer, overlay, overlayId, previewValues, previewIndex, setOwnMenuLock, setPreviewLayer]);
  useEffect(() => () => {
    cancelPreviewTimer();
    ++pressVersion.current;
    ++menuVersion.current;
    ++animationVersion.current;
    previewValues.progress.stopAnimation();
    overlay.dismiss(overlayId);
    setOwnMenuLock(false);
    setPreviewLayer(previewIndex, false);
  }, [cancelPreviewTimer, overlay, overlayId, previewValues, previewIndex, setOwnMenuLock, setPreviewLayer]);
  useEffect(() => {
    if (overlayPrepared.current && (listing.status !== 'complete' || moving || selected || loading)) resetOverlay();
  }, [listing.status, moving, selected, loading, resetOverlay]);
  const previousWindow = useRef({ width, height: windowHeight });
  useEffect(() => {
    if (previousWindow.current.width === width && previousWindow.current.height === windowHeight) return;
    previousWindow.current = { width, height: windowHeight };
    resetOverlay();
  }, [width, windowHeight, resetOverlay]);
  const folder = item.kind === 'folder';
  const parent = 'parentPath' in item ? item.parentPath : path;
  const address = [...parent, item.name].join('/');
  const displayParent = 'parentDisplayPath' in item ? item.parentDisplayPath ?? parent : parent;
  const prefix = 'parentPath' in item ? (expand ? displayParent.slice(path.length) : displayParent) : [];
  const mediaKind = item.kind === 'photo' || item.kind === 'video' ? item.kind : null;
  const canEdit = selection(item) !== null;
  const canShowCover = !!mediaKind && parent.length > 0;
  const previewEnabled = listing.status === 'complete' && !moving;
  const previewData = useLibraryPreview({
    rootId: listing.status === 'complete' ? listing.rootId : '', address, item,
    enabled: previewEnabled && previewVisible,
  });
  const displayedPreview = previewData;
  const label = (
    <Text numberOfLines={1} testID={mediaKind ? undefined : `library.item.${item.name}`}
      style={[styles.itemLabel, currentColumns !== 1 && !selected && !moving && styles.gridItemLabel, { color: colors.text }]}>
      {prefix.length > 0 && <Text style={{ color: dark ? '#A3A3A3' : '#737373' }}>{prefix.join('/') + '/'}</Text>}
      {item.displayName || item.name}
    </Text>
  );
  const row = [styles.row, { borderBottomColor: colors.border }];
  const marked = selected?.some((entry) => selectionPath(entry) === [...parent, item.name].join('/'));
  const preview = previewEnabled ? (
    <LibraryPreviewView item={item} data={displayedPreview}
      onDisplayed={previewVisible ? thumbnailDisplayed : undefined} displayVersion={measurementVersion}
      ratio={aspectRatios[currentColumns]} photoLabel={text.photo} videoLabel={text.video}
      selected={!!selected && !moving && !!marked} />
  ) : null;
  const canFavorite = item.kind === 'folder' || item.kind === 'photo' || item.kind === 'video';
  const canExtract = item.kind === 'archive' && /\.(zip|rar|[r-z]\d{2})$/i.test(item.name);

  const beginMove = () => {
    setFilter('all');
    const source = selection(item);
    if (source) setMoving([source]);
  };
  const favorite = (favoritedAt: number) => {
    const target = selection(item);
    if (!target) return;
    void favoriteIndexedEntry(db, target.rootId, selectionPath(target), target.expectedIdentity, favoritedAt)
      .then((saved) => setNotice(saved ? text.favoriteAdded : text.renameBlocked))
      .catch((error) => { reportException('index', 'favorite', error); return setNotice(text.saveError); });
  };
  const setCover = (frameMs: number | null) => {
    if (!canShowCover || listing.status !== 'complete' || !item.stableIdentity || !mediaKind) {
      reportDiagnostic('albumCover', 'sourceUnavailable');
      setNotice(text.mediaUnavailable);
      return;
    }
    const rootId = listing.rootId;
    const identity = item.stableIdentity;
    setNotice('');
    void (async () => {
      const result = await persistAlbumCover(
        () => getCoverImage(rootId, address, identity, mediaKind === 'video', frameMs ?? 0),
        (jpeg) => saveVerifiedAlbumCover(db, rootId, address, identity, mediaKind, jpeg, frameMs, observeFile, listing.label),
      );
      setNotice(result === 'saved' ? text.coverSaved : result === 'saveFailed' ? text.saveError : text.mediaUnavailable);
    })().catch((error) => { reportException('index', 'saveCover', error); return setNotice(text.saveError); });
  };
  const playMedia = (forCover = false) => {
    if (forCover && !item.stableIdentity) {
      reportDiagnostic('albumCover', 'sourceUnavailable');
      setNotice(text.mediaUnavailable);
      return;
    }
    if (!mediaKind || listing.status !== 'complete' || inFlightRef.current) return;
    const rootId = listing.rootId;
    inFlightRef.current = true;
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
      ...(forCover ? { autoPlay: true } : {}),
      onCoverSaved: () => {
        setNotice(text.coverSaved);
      },
    };
    void openLibraryMedia(db, { ...source, onViewed: (current) => {
      rememberMedia({ source: { ...source, ...current }, entries: playlist });
    } }, playlist).then((opened) => {
      if (opened) beginMediaReturn();
      if (!opened) setNotice(text.mediaUnavailable);
    }).catch((error) => { reportException('index', forCover ? 'coverPlayback' : 'playback', error); return setNotice(text.mediaUnavailable); }).finally(() => {
      inFlightRef.current = false;
    });
  };

  const actions: MenuAction[] = [
    { id: 'select', title: text.selectItem, symbol: 'checkmark.circle', disabled: !canEdit },
    { id: 'rename', title: text.rename, symbol: 'pencil', disabled: !canEdit },
    { id: 'move', title: text.move, symbol: 'folder', disabled: !canEdit },
    ...(canExtract ? [{ id: 'extract' as const, title: text.extract, symbol: 'archivebox' as const, disabled: !canEdit }] : []),
    ...(canFavorite ? [{ id: 'compress' as const, title: text.compress, symbol: 'archivebox' as const, disabled: !canEdit }] : []),
    ...(canFavorite ? [{ id: 'favorite' as const, title: text.addFavorite, symbol: 'star' as const, disabled: !canEdit }] : []),
    ...(canShowCover ? [{ id: 'cover' as const, title: text.setCover, symbol: 'photo' as const }] : []),
    { id: 'delete', title: text.delete, symbol: 'trash', destructive: true, disabled: !canEdit },
  ];

  const executeAction = (id: MenuAction['id'], favoritedAt?: number) => {
    if (id === 'select') toggleSelection(item);
    else if (id === 'rename') requestRename(item);
    else if (id === 'move') beginMove();
    else if (id === 'extract') requestExtract(item);
    else if (id === 'compress') {
      const target = selection(item);
      if (target) requestZip([target]);
    } else if (id === 'favorite' && favoritedAt !== undefined) favorite(favoritedAt);
    else if (id === 'cover') {
      if (mediaKind === 'photo') setCover(null);
      else playMedia(true);
    }
    else if (id === 'delete') {
      const target = selection(item);
      if (target) requestTrash([target]);
    }
  };

  const startPrepared = (token: number) => {
    if (token !== menuVersion.current || !overlayPrepared.current || !overlayReady.current || previewStarted.current) return;
    // Reduced motion must not reveal the menu before the long press is recognized.
    if (reduceMotion && pressStartedAt.current !== null && !menuLocked.current) return;
    previewTimeline.schedule(pressStartedAt.current, menuLocked.current, (duration) => {
      if (token !== menuVersion.current || !overlayPrepared.current) return;
      previewStarted.current = true;
      animateContextPreview(previewValues, 1, duration, reduceMotion);
    });
  };
  const closeContextMenu = (token = menuVersion.current) => {
    if (token !== menuVersion.current) return;
    cancelPreviewTimer();
    ++pressVersion.current;
    ++menuVersion.current;
    const closing = ++animationVersion.current;
    longPressActivated.current = false;
    overlay.update(overlayId, { interactive: false });
    if (!previewStarted.current) { resetOverlay(); return; }
    animateContextPreview(previewValues, 0, 100, reduceMotion, () => {
      if (closing === animationVersion.current) resetOverlay();
    });
  };
  const onMenuAction = (token: number, id: string) => {
    if (token !== menuVersion.current) return;
    const action = actions.find((candidate) => candidate.id === id);
    if (!action || action.disabled) return;
    closeContextMenu(token);
    executeAction(action.id, Date.now());
  };
  const prepareOverlay = (rect: ContextRect, viewport: ContextRect, token: number, interactive: boolean) => {
    if (token !== menuVersion.current) return;
    const placement = contextPreviewPlacement(rect, viewport);
    setContextPreviewDestination(previewValues, placement);
    setPreviewLayer(previewIndex, true);
    overlayPrepared.current = true;
    overlayReady.current = false;
    overlay.present({
      id: overlayId, target: rect, placement, values: previewValues, interactive, actions, preview,
      dismissLabel: text.cancel, background: dark ? '#252529' : '#F4F4F6', border: colors.border, text: colors.text,
      onReady: () => {
        if (token !== menuVersion.current || !overlayPrepared.current) return;
        overlayReady.current = true;
        startPrepared(token);
      },
      onCancel: () => closeContextMenu(token),
      onAction: (id) => onMenuAction(token, id),
    });
  };
  const measurePreview = (target: ElementRef<typeof View>, callback: (target: ContextRect, viewport: ContextRect) => void,
    unavailable?: () => void) => {
    // Request both measurements together. The preview wrapper itself is not transformed.
    if (!listViewportRef.current) { unavailable?.(); return; }
    let viewport: ContextRect | null = null;
    let item: ContextRect | null = null;
    let failed = false;
    const finish = () => { if (!failed && item && viewport) callback(item, viewport); };
    const fail = () => { if (!failed) { failed = true; unavailable?.(); } };
    listViewportRef.current.measureInWindow((vx, vy, vw, vh) => {
      if (vw <= 0 || vh <= 0) { fail(); return; }
      viewport = { x: vx, y: vy, width: vw, height: vh };
      finish();
    });
    target.measureInWindow((x, y, width, height) => {
      if (width <= 0 || height <= 0) { fail(); return; }
      item = { x, y, width, height };
      finish();
    });
  };
  const openContextMenu = (target: ElementRef<typeof View> | null, reusePress = false) => {
    if (!target || loading || moving || selected || listing.status !== 'complete') {
      if (reusePress) closeContextMenu();
      return;
    }
    if (!reusePress) resetOverlay();
    const token = reusePress ? menuVersion.current : ++menuVersion.current;
    ++pressVersion.current;
    let revision = listGeometryRevision.current;
    let retries = 0;
    const show = (rect: ContextRect, viewport: ContextRect) => {
      if (token !== menuVersion.current) return;
      if (revision !== listGeometryRevision.current) {
        // Native momentum may finish after the lock is requested. Measure the
        // settled position before presenting either kind of menu.
        if (retries++ < 3) {
          if (reusePress) {
            overlay.dismiss(overlayId);
            overlayPrepared.current = false;
            overlayReady.current = false;
            previewStarted.current = false;
            previewValues.progress.stopAnimation();
            previewValues.progress.setValue(0);
          }
          requestAnimationFrame(() => {
            if (token !== menuVersion.current || target !== entryRef.current) return;
            revision = listGeometryRevision.current;
            measurePreview(target, show, () => { if (token === menuVersion.current) resetOverlay(); });
          });
        } else resetOverlay();
        return;
      }
      cancelPreviewTimer();
      setOwnMenuLock(true);
      if (overlayPrepared.current) {
        // Once recognized, the preview stays at its final size while the menu is open.
        if (overlayReady.current && previewStarted.current && pressStartedAt.current !== null) {
          previewValues.progress.stopAnimation();
          previewValues.progress.setValue(1);
        }
        overlay.update(overlayId, { interactive: true, actions, onAction: (id) => onMenuAction(token, id) });
        startPrepared(token);
      } else prepareOverlay(rect, viewport, token, true);
    };
    const cached = pressedGeometry.current;
    if (reusePress && cached?.target === target && cached.revision === revision && cached.width === width && cached.height === windowHeight) {
      show(cached.rect, cached.viewport);
      return;
    }
    measurePreview(target, show, () => { if (token === menuVersion.current) resetOverlay(); });
  };
  const handleLongPress = () => {
    longPressActivated.current = true;
    // Freeze the list as soon as the gesture is recognized, before asynchronous
    // window measurements or the menu animation finish.
    setOwnMenuLock(true);
    openContextMenu(entryRef.current, true);
  };
  const onContextLongPress = Platform.OS === 'ios' && !selected && !moving && listing.status === 'complete'
    ? handleLongPress : undefined;
  const onPressIn = () => {
    resetOverlay();
    const token = ++menuVersion.current;
    const version = ++pressVersion.current;
    pressStartedAt.current = performance.now();
    const revision = listGeometryRevision.current;
    const target = entryRef.current;
    if (onContextLongPress && target) measurePreview(target, (rect, viewport) => {
      if (version !== pressVersion.current || token !== menuVersion.current ||
        revision !== listGeometryRevision.current || target !== entryRef.current) return;
      pressedGeometry.current = { target, rect, viewport, revision, width, height: windowHeight };
      prepareOverlay(rect, viewport, token, false);
    });
  };
  const onPressOut = () => {
    cancelPreviewTimer();
    if (!longPressActivated.current) closeContextMenu();
  };
  const shouldSkipPress = () => {
    return longPressActivated.current;
  };
  const animatedPreview = preview && (
    <View ref={entryRef} collapsable={false} style={[
      currentColumns !== 1 && { width: '100%' }, previewActive && styles.previewLayer,
    ]}>
      <View style={{ opacity: previewActive ? 0 : 1 }}>{preview}</View>
    </View>
  );
  const content = currentColumns === 1
    ? <View style={[styles.fileRow, styles.caption]}>{animatedPreview}{label}</View>
    : <>{animatedPreview}{label}</>;
  const entry = selected && !moving ? (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: !!marked, disabled: !canEdit }}
      accessibilityLabel={item.displayName || item.name} disabled={!canEdit} onPress={() => toggleSelection(item)} style={styles.fileName}>
      {content}
    </Pressable>
  ) : mediaKind && !moving ? (
    <Pressable testID={`library.media.${item.name}`} accessibilityRole="button" disabled={loading}
      style={styles.fileName} delayLongPress={contextLongPressDelay} onPressIn={onPressIn} onPressOut={onPressOut}
      onLongPress={onContextLongPress}
      onPress={() => {
        if (shouldSkipPress()) return;
        playMedia();
      }}>{content}</Pressable>
  ) : folder || 'parentPath' in item ? (
    <Pressable accessibilityRole="button" testID={`library.folder.${item.name}`} disabled={loading} style={styles.fileName}
      delayLongPress={contextLongPressDelay} onPressIn={onPressIn} onPressOut={onPressOut} onLongPress={onContextLongPress}
      onPress={() => {
        if (shouldSkipPress()) return;
        void load(folder ? [...parent, item.name] : parent);
      }}>
      {content}
    </Pressable>
  ) : <Pressable style={styles.fileName} delayLongPress={contextLongPressDelay} onPressIn={onPressIn} onPressOut={onPressOut}
    onLongPress={onContextLongPress}>{content}</Pressable>;

  return (
    <View collapsable={false} style={[currentColumns === 1 ? [row, styles.fileRow] : {
      width: (width - 32) / currentColumns, padding: 4, position: 'relative' as const,
    }, previewActive && styles.previewLayer]}>
      <View collapsable={false} style={[styles.fileName, previewActive && styles.previewLayer]}>{entry}</View>
      {canEdit && selected && !moving && currentColumns === 1 && (
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: !!marked }}
          onPress={() => toggleSelection(item)} style={styles.selectBox}>
          <Text style={{ color: colors.text }}>{marked ? '✓' : text.selectItem}</Text>
        </Pressable>
      )}
      {!selected && !moving && (currentColumns === 1 ? (
        <>
          {canEdit && <><Pressable accessibilityRole="button" testID={`library.rename.${item.name}`} disabled={loading}
            onPress={() => requestRename(item)} style={styles.rowAction}>
            <Text style={{ color: colors.text }}>{text.rename}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" testID={`library.move.${item.name}`} disabled={loading}
            onPress={beginMove} style={styles.rowAction}>
            <Text style={{ color: colors.text }}>{text.move}</Text>
          </Pressable></>}
          <Pressable accessibilityLabel={text.itemActions} testID={`library.actions.${item.name}`} disabled={loading}
            onPress={() => openContextMenu(entryRef.current)} style={styles.rowAction}>
            <SymbolView name="ellipsis" size={20} tintColor={colors.text} />
          </Pressable>
        </>
      ) : <Pressable accessibilityRole="button" accessibilityLabel={text.itemActions}
        testID={`library.actions.${item.name}`} disabled={loading} onPress={() => openContextMenu(entryRef.current)} hitSlop={6}
        style={[styles.cardAction, { backgroundColor: colors.background }]}>
        <SymbolView name="ellipsis" size={16} tintColor={colors.text} />
      </Pressable>)}
    </View>
  );
}
