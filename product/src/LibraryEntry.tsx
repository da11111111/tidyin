import type { SQLiteDatabase } from 'expo-sqlite';
import type { useTheme } from 'expo-router/react-navigation';
import { SymbolView } from 'expo-symbols';
import { ActionSheetIOS, Alert, Button, Pressable, Text, View } from 'react-native';

import { LibraryPreview } from './LibraryPreview';
import { reportException } from './diagnostics';
import type { useLabels } from './labels';
import { libraryStyles as styles } from './libraryStyles';
import { favoriteIndexedEntry, resetAlbumCover, saveAlbumCover } from './mediaIndex';
import { selectionPath, type MoveSelection } from './moveSelection';
import { openLibraryMedia, type LibraryMedia } from './openLibraryMedia';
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
  load: (path: readonly string[], selecting?: boolean) => Promise<void>;
};

export function renderLibraryEntry(item: ScannedEntry | LibraryMatch, ctx: LibraryEntryContext) {
  const { db, path, expand, moving, selected, loading, listing, files, currentColumns, colors, dark,
    width, text, coverRevision, selection, setFilter, setMoving, setNotice, setCoverRevision,
    requestRename, requestExtract, requestTrash, requestZip, toggleSelection, inFlight, setLoading, load } = ctx;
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
  const favorite = () => {
    const target = selection(item);
    if (!target) return;
    void favoriteIndexedEntry(db, target.rootId, selectionPath(target), target.expectedIdentity, Date.now())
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
  const editCover = () => {
    if (mediaKind !== 'video') { setCover(null); return; }
    Alert.prompt(text.coverTime, undefined, [
      { text: text.cancel, style: 'cancel' },
      { text: text.setCover, onPress: (value) => {
        const seconds = value?.trim().replace(',', '.');
        if (!seconds || !/^\d+(\.\d{1,3})?$/.test(seconds) || Number(seconds) > 315_360_000) {
          setNotice(text.coverTimeError);
          return;
        }
        setCover(Math.round(Number(seconds) * 1000));
      } },
    ], 'plain-text', '0', 'decimal-pad');
  };
  const options = () => {
    const actions = [
      { title: text.rename, run: () => requestRename(item) },
      { title: text.move, run: beginMove },
      { title: text.moveToTrash, run: () => {
        const target = selection(item);
        if (target) requestTrash([target]);
      } },
      ...(canExtract ? [{ title: text.extract, run: () => requestExtract(item) }] : []),
      ...(canFavorite ? [{ title: text.compress, run: () => {
        const target = selection(item);
        if (target) requestZip([target]);
      } }] : []),
      ...(canFavorite ? [{ title: text.addFavorite, run: favorite }] : []),
      ...(mediaKind && parent.length ? [{ title: text.setCover, run: editCover }] : []),
      ...(folder ? [{ title: text.resetCover, run: () => {
        const target = selection(item);
        if (target) void resetAlbumCover(db, target.rootId, address, target.expectedIdentity)
          .then(() => setCoverRevision((revision) => revision + 1)).catch((error) => { reportException('index', 'resetCover', error); return setNotice(text.saveError); });
      } }] : []),
    ];
    ActionSheetIOS.showActionSheetWithOptions({
      options: [...actions.map(({ title }) => title), text.cancel],
      cancelButtonIndex: actions.length,
    }, (choice) => actions[choice]?.run());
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
      style={styles.fileName} onPress={() => {
      if (listing.status !== 'complete' || inFlight.current) return;
      const rootId = listing.rootId;
      inFlight.current = true;
      setLoading(true);
      setNotice('');
      const playlist = files.flatMap((entry): LibraryMedia[] => {
        if (entry.kind !== 'photo' && entry.kind !== 'video') return [];
        const parent = 'parentPath' in entry ? entry.parentPath : path;
        return [{ path: [...parent, entry.name].join('/'), identity: entry.stableIdentity, kind: entry.kind }];
      });
      void openLibraryMedia(db, {
        rootId, path: address, identity: item.stableIdentity,
        kind: mediaKind, dismissTitle: text.closeViewer, speedTitle: text.speed,
        favoriteTitle: text.addFavorite, coverTitle: text.setCover, cancelTitle: text.cancel,
        onCoverSaved: () => {
          setCoverRevision((revision) => revision + 1);
          setNotice(text.coverSaved);
        },
      }, playlist).then((opened) => {
        if (!opened) setNotice(text.mediaUnavailable);
      }).catch((error) => { reportException('index', 'playback', error); return setNotice(text.mediaUnavailable); }).finally(() => {
        inFlight.current = false;
        setLoading(false);
      });
    }}>{content}</Pressable>
  ) : folder || 'parentPath' in item ? (
    <Pressable accessibilityRole="button" testID={`library.folder.${item.name}`} disabled={loading} style={styles.fileName}
      onPress={() => { void load(folder ? [...parent, item.name] : parent); }}>
      {content}
    </Pressable>
  ) : <View style={styles.fileName}>{content}</View>;
  return (
    <View style={currentColumns === 1 ? [row, styles.fileRow] : {
      width: (width - 32) / currentColumns, padding: 4, position: 'relative',
    }}>
      {entry}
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
          <Button title={text.rename} testID={`library.rename.${item.name}`} disabled={loading} onPress={() => requestRename(item)} />
          <Button title={text.move} testID={`library.move.${item.name}`} disabled={loading} onPress={beginMove} />
          <Button title="…" accessibilityLabel={text.itemActions}
            testID={`library.actions.${item.name}`} disabled={loading} onPress={options} />
        </>
      ) : <Pressable accessibilityRole="button" accessibilityLabel={text.itemActions}
        testID={`library.actions.${item.name}`} disabled={loading} onPress={options} hitSlop={6}
        style={[styles.cardAction, { backgroundColor: colors.background }]}>
        <SymbolView name="ellipsis" size={16} tintColor={colors.text} />
      </Pressable>)}
    </View>
  );
}
