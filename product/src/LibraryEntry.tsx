import type { SQLiteDatabase } from 'expo-sqlite';
import type { useTheme } from 'expo-router/react-navigation';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { useEffect, useRef, useState, type ElementRef } from 'react';
import { Animated, Modal, Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';

import { LibraryPreview } from './LibraryPreview';
import { reportException } from './diagnostics';
import type { useLabels } from './labels';
import { libraryStyles as styles } from './libraryStyles';
import { favoriteIndexedEntry, saveAlbumCover } from './mediaIndex';
import { selectionPath, type MoveSelection } from './moveSelection';
import { openLibraryMedia, type LibraryMedia, type LibraryMediaSession, type LibraryMediaSource } from './openLibraryMedia';
import { getCoverImage, type DirectoryListing } from './rootFiles';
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
  width: number;
  text: ReturnType<typeof useLabels>;
  coverRevision: number;
  selection: (item: Entry) => ZipSelection | null;
  setFilter: (value: 'all') => void;
  setMoving: (value: readonly MoveSelection[]) => void;
  setNotice: (value: string) => void;
  setCoverRevision: (update: (previous: number) => number) => void;
  requestRename: (item: Entry) => void;
  requestExtract: (item: Entry) => void;
  requestTrash: (entries: readonly ZipSelection[]) => void;
  requestZip: (items?: readonly ZipSelection[] | null) => void;
  toggleSelection: (item: Entry) => void;
  inFlight: { current: boolean };
  setLoading: (value: boolean) => void;
  rememberMedia: (session: LibraryMediaSession) => void;
  load: (path: readonly string[], selecting?: boolean) => Promise<void>;
};

type MenuAction = { id: 'select' | 'rename' | 'move' | 'extract' | 'compress' | 'favorite' | 'cover' | 'delete';
  title: string; symbol: SFSymbol; destructive?: boolean };

export function LibraryEntry({ item, ctx }: { item: Entry; ctx: LibraryEntryContext }) {
  const [menu, setMenu] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const longPressActivated = useRef(false);
  const [pressScale] = useState(() => new Animated.Value(1));
  const [menuTargetScale] = useState(() => new Animated.Value(0.94));
  const entryRef = useRef<ElementRef<typeof View>>(null);
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const { db, path, expand, moving, selected, loading, listing, files, currentColumns, colors, dark,
    width, text, coverRevision, selection, setFilter, setMoving, setNotice, setCoverRevision,
    requestRename, requestExtract, requestTrash, requestZip, toggleSelection, inFlight: inFlightRef, setLoading, load,
    rememberMedia } = ctx;
  const folder = item.kind === 'folder';
  const parent = 'parentPath' in item ? item.parentPath : path;
  const address = [...parent, item.name].join('/');
  const prefix = 'parentPath' in item ? (expand ? parent.slice(path.length) : parent) : [];
  const mediaKind = item.kind === 'photo' || item.kind === 'video' ? item.kind : null;
  const canEdit = selection(item) !== null;
  const label = (
    <Text numberOfLines={1} testID={mediaKind ? undefined : `library.item.${item.name}`}
      style={{ color: colors.text, paddingRight: currentColumns !== 1 && !selected && !moving && canEdit ? 26 : 0 }}>
      {prefix.length > 0 && <Text style={{ color: dark ? '#A3A3A3' : '#737373' }}>{prefix.join('/') + '/'}</Text>}
      {item.name}
    </Text>
  );
  const row = [styles.row, { borderBottomColor: colors.border }];
  const marked = selected?.some((entry) => selectionPath(entry) === [...parent, item.name].join('/'));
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
    const target = selection(item);
    if (!target) return;
    void (async () => {
      const jpeg = await getCoverImage(target.rootId, address, target.expectedIdentity, mediaKind === 'video', frameMs ?? 0);
      const saved = jpeg && await saveAlbumCover(db, target.rootId, address, target.expectedIdentity, jpeg, frameMs);
      if (saved) setCoverRevision((revision) => revision + 1);
      setNotice(saved ? text.coverSaved : text.mediaUnavailable);
    })().catch((error) => { reportException('index', 'saveCover', error); return setNotice(text.saveError); });
  };
  const playMedia = (forCover = false) => {
    if (!mediaKind || listing.status !== 'complete' || inFlightRef.current) return;
    const rootId = listing.rootId;
    inFlightRef.current = true;
    setLoading(true);
    setNotice('');
    const playlist = files.flatMap((entry): LibraryMedia[] => {
      if (entry.kind !== 'photo' && entry.kind !== 'video') return [];
      const entryParent = 'parentPath' in entry ? entry.parentPath : path;
      return [{ path: [...entryParent, entry.name].join('/'), identity: entry.stableIdentity, kind: entry.kind }];
    });
    const source: LibraryMediaSource = {
      rootId, path: address, identity: item.stableIdentity,
      kind: mediaKind, dismissTitle: text.closeViewer, speedTitle: text.speed,
      favoriteTitle: text.addFavorite, coverTitle: parent.length ? text.setCover : undefined,
      cancelTitle: text.cancel,
      ...(forCover ? { autoPlay: true } : {}),
      onCoverSaved: () => {
        setCoverRevision((revision) => revision + 1);
        setNotice(text.coverSaved);
      },
    };
    void openLibraryMedia(db, { ...source, onViewed: (current) => {
      rememberMedia({ source: { ...source, ...current }, entries: playlist });
    } }, playlist).then((opened) => {
      if (!opened) setNotice(text.mediaUnavailable);
    }).catch((error) => { reportException('index', forCover ? 'coverPlayback' : 'playback', error); return setNotice(text.mediaUnavailable); }).finally(() => {
      inFlightRef.current = false;
      setLoading(false);
    });
  };

  const actions: MenuAction[] = [
    ...(canEdit ? [{ id: 'select' as const, title: text.selectItem, symbol: 'checkmark.circle' as const }] : []),
    ...(canEdit ? [{ id: 'rename' as const, title: text.rename, symbol: 'pencil' as const }] : []),
    ...(canEdit ? [{ id: 'move' as const, title: text.move, symbol: 'folder' as const }] : []),
    ...(canExtract ? [{ id: 'extract' as const, title: text.extract, symbol: 'archivebox' as const }] : []),
    ...(canFavorite ? [{ id: 'compress' as const, title: text.compress, symbol: 'archivebox' as const }] : []),
    ...(canFavorite ? [{ id: 'favorite' as const, title: text.addFavorite, symbol: 'star' as const }] : []),
    ...(mediaKind && parent.length ? [{ id: 'cover' as const, title: text.setCover, symbol: 'photo' as const }] : []),
    ...(canEdit ? [{ id: 'delete' as const, title: text.delete, symbol: 'trash' as const, destructive: true }] : []),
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

  const openContextMenu = (target: ElementRef<typeof View> | null) => {
    if (!target || loading || moving || selected || !canEdit || listing.status !== 'complete') return;
    target.measureInWindow((x, y, measuredWidth, measuredHeight) => {
      setMenu({ x, y, width: measuredWidth, height: measuredHeight });
    });
  };
  const handleLongPress = () => {
    longPressActivated.current = true;
    openContextMenu(entryRef.current);
  };
  useEffect(() => {
    if (!menu) return;
    menuTargetScale.setValue(0.94);
    Animated.spring(menuTargetScale, { toValue: 1.1, speed: 24, bounciness: 4, useNativeDriver: true }).start();
  }, [menu, menuTargetScale]);
  const onContextLongPress = Platform.OS === 'ios' && canEdit && !selected && !moving && listing.status === 'complete'
    ? handleLongPress : undefined;
  const onPressIn = () => {
    longPressActivated.current = false;
    if (onContextLongPress) {
      Animated.spring(pressScale, { toValue: 1.06, speed: 28, bounciness: 3, useNativeDriver: true }).start();
    }
  };
  const onPressOut = () => {
    Animated.spring(pressScale, { toValue: 1, speed: 30, bounciness: 2, useNativeDriver: true }).start();
  };
  const shouldSkipPress = () => {
    if (!longPressActivated.current) return false;
    longPressActivated.current = false;
    return true;
  };
  const preview = listing.status === 'complete' && !moving ? (
    <LibraryPreview key={JSON.stringify([listing.rootId, address, item.stableIdentity, item.sizeBytes, item.modifiedAt, folder ? coverRevision : 0])}
      rootId={listing.rootId} address={address} item={item}
      ratio={aspectRatios[currentColumns]} photoLabel={text.photo} videoLabel={text.video} />
  ) : null;
  const content = currentColumns === 1
    ? <View style={[styles.fileRow, styles.caption]}>{preview}{label}</View>
    : <>{preview}{label}</>;
  const entry = selected && !moving ? (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: !!marked, disabled: !canEdit }}
      accessibilityLabel={item.name} disabled={!canEdit} onPress={() => toggleSelection(item)} style={styles.fileName}>
      {content}
    </Pressable>
  ) : mediaKind && !moving ? (
    <Pressable testID={`library.media.${item.name}`} accessibilityRole="button" disabled={loading}
      style={styles.fileName} delayLongPress={300} onPressIn={onPressIn} onPressOut={onPressOut}
      onLongPress={onContextLongPress}
      onPress={() => {
        if (shouldSkipPress()) return;
        playMedia();
      }}>{content}</Pressable>
  ) : folder || 'parentPath' in item ? (
    <Pressable accessibilityRole="button" testID={`library.folder.${item.name}`} disabled={loading} style={styles.fileName}
      delayLongPress={300} onPressIn={onPressIn} onPressOut={onPressOut} onLongPress={onContextLongPress}
      onPress={() => {
        if (shouldSkipPress()) return;
        void load(folder ? [...parent, item.name] : parent);
      }}>
      {content}
    </Pressable>
  ) : <Pressable style={styles.fileName} delayLongPress={300} onPressIn={onPressIn} onPressOut={onPressOut}
    onLongPress={onContextLongPress}>{content}</Pressable>;

  return (
    <View style={currentColumns === 1 ? [row, styles.fileRow] : {
      width: (width - 32) / currentColumns, padding: 4, position: 'relative',
    }}>
      <Animated.View ref={entryRef} collapsable={false} style={[styles.fileName, { transform: [{ scale: pressScale }] }]}>
        {entry}
      </Animated.View>
      {canEdit && selected && !moving && currentColumns === 1 && (
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: !!marked }}
          onPress={() => toggleSelection(item)} style={styles.selectBox}>
          <Text style={{ color: colors.text }}>{marked ? '✓' : text.selectItem}</Text>
        </Pressable>
      )}
      {canEdit && selected && !moving && currentColumns !== 1 && <View pointerEvents="none" style={styles.mark}>
        <SymbolView name={marked ? 'checkmark.circle.fill' : 'circle'} size={24} tintColor={marked ? colors.primary : '#FFFFFF'} />
      </View>}
      {canEdit && !selected && !moving && (currentColumns === 1 ? (
        <>
          <Pressable accessibilityRole="button" testID={`library.rename.${item.name}`} disabled={loading}
            onPress={() => requestRename(item)} style={styles.rowAction}>
            <Text style={{ color: colors.text }}>{text.rename}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" testID={`library.move.${item.name}`} disabled={loading}
            onPress={beginMove} style={styles.rowAction}>
            <Text style={{ color: colors.text }}>{text.move}</Text>
          </Pressable>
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
      <Modal visible={!!menu} transparent animationType="fade" onRequestClose={() => setMenu(null)}>
        {menu && listing.status === 'complete' && <View style={styles.contextOverlay}>
          <Pressable accessibilityLabel={text.cancel} style={styles.contextBackdrop} onPress={() => setMenu(null)} />
          <Animated.View style={[
            styles.contextTarget,
            { left: Math.max(12, Math.min(menu.x, screenWidth - menu.width - 12)),
              top: Math.max(12, Math.min(menu.y, screenHeight - menu.height - 12)),
              width: menu.width, minHeight: menu.height, borderColor: colors.border, backgroundColor: colors.card,
              transform: [{ scale: menuTargetScale }] },
          ]} pointerEvents="none">
            <View>
              <LibraryPreview rootId={listing.rootId} address={address} item={item}
                ratio={aspectRatios[currentColumns]} photoLabel={text.photo} videoLabel={text.video} />
              <Text numberOfLines={1} style={{ color: colors.text, marginTop: 5 }}>{item.name}</Text>
            </View>
          </Animated.View>
          <ScrollView style={[
            styles.contextMenu,
            { left: Math.max(12, Math.min(menu.x, screenWidth - 252)),
              top: Math.max(12, Math.min(menu.y + menu.height * 1.1 + 8, screenHeight - Math.min(actions.length, 7) * 48 - 28)),
              maxHeight: screenHeight - 32, backgroundColor: dark ? '#252529' : '#F4F4F6', borderColor: colors.border },
          ]}>
            {actions.map((action) => <Pressable key={action.title} accessibilityRole="button" onPress={() => {
              setMenu(null);
              executeAction(action.id, Date.now());
            }} style={styles.contextAction}>
              <SymbolView name={action.symbol} size={19} tintColor={action.destructive ? '#FF453A' : colors.text} />
              <Text numberOfLines={1} style={{ flex: 1, color: action.destructive ? '#FF453A' : colors.text, fontSize: 16 }}>
                {action.title}
              </Text>
            </Pressable>)}
          </ScrollView>
        </View>}
      </Modal>
    </View>
  );
}
