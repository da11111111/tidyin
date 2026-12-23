import { reportException } from './diagnostics.ts';
import { libraryTraceKind, traceLibraryEvent } from './libraryInteractionTrace';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { Animated, Image, StyleSheet, Text, View } from 'react-native';
import { useAppear } from './useAppear';

import { readAlbum } from './albumCover';
import { ContextContents } from './ContextContents';
import { readPreviewDirectory } from './previewDirectory';
import { forgetPreview, getPreviewCache, lastPreview, peekPreviewCache, previewCacheGeneration, putPreviewCache, subscribePreviewCache, type PreviewData } from './previewCache';
import { readAlbumCover } from './mediaIndex';
import { playbackTime } from './historyText';
import { getThumbnail, getVideoDuration } from './rootFiles';
import { createThumbnailRequests } from './thumbnailRequests';
import type { FileKind, ScannedEntry } from './scanPlan';
import { gridPreviewRadius } from './contextMenuLayout';

const symbols: Record<FileKind, SFSymbol> = {
  folder: 'folder', photo: 'photo', video: 'play.rectangle', archive: 'archivebox', other: 'doc',
};
const requestThumbnail = createThumbnailRequests(getThumbnail);

type PreviewSource = {
  rootId: string;
  address: string;
  item: ScannedEntry;
  revision?: number;
  enabled?: boolean;
  traceIndex?: number;
};
const previewKey = (rootId: string, address: string, item: PreviewItem, revision: number) =>
  JSON.stringify([rootId, address, item.kind, item.stableIdentity, item.modifiedAt, item.sizeBytes, revision]);

type PreviewItem = Pick<ScannedEntry, 'kind' | 'stableIdentity' | 'modifiedAt' | 'sizeBytes'>;

async function resolvePreview(
  db: SQLiteDatabase, rootId: string, address: string,
  { kind, stableIdentity, modifiedAt, sizeBytes }: PreviewItem, signal: AbortSignal,
): Promise<string | null> {
  if (kind === 'folder') {
    const started = performance.now();
    const manual = stableIdentity ? await readAlbumCover(db, rootId, address, stableIdentity).catch((error) => { reportException('LibraryPreview', 'readCover', error); return null; }) : null;
    if (signal.aborted) return null;
    if (manual) return 'data:image/jpeg;base64,' + manual;
    const album = await readAlbum((path) => readPreviewDirectory(db, rootId, path, signal),
      rootId, address.split('/'), signal, () => {});
    // Step 8: time spent finding the cover, for the scrolling measurement.
    traceLibraryEvent('optimizationStep', { value: 8, duration: performance.now() - started, ready: !!album });
    if (signal.aborted || !album?.item.stableIdentity) return null;
    const { item, parent } = album;
    return requestThumbnail([rootId, [...parent, item.name].join('/'), album.item.stableIdentity, item.kind === 'video', 0, item.modifiedAt, item.sizeBytes], signal);
  }
  if (!stableIdentity || (kind !== 'photo' && kind !== 'video')) return null;
  return requestThumbnail([rootId, address, stableIdentity, kind === 'video', 0, modifiedAt, sizeBytes], signal);
}

/** Resolve the listed folders' covers before they scroll into view. One at a
 * time, so cells on screen keep the other request slot. */
export function usePreviewPrefetch(rootId: string, path: readonly string[], items: readonly ScannedEntry[], enabled: boolean) {
  const db = useSQLiteContext();
  const generation = useSyncExternalStore(subscribePreviewCache, previewCacheGeneration, previewCacheGeneration);
  const folder = path.join('/');
  useEffect(() => {
    if (!enabled || !rootId) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      for (const item of items) {
        if (signal.aborted) return;
        if (item.kind !== 'folder' || 'parentPath' in item) continue;
        const address = folder ? `${folder}/${item.name}` : item.name;
        const key = previewKey(rootId, address, item, 0);
        if (peekPreviewCache(key)) continue;
        try {
          const uri = await resolvePreview(db, rootId, address, item, signal);
          if (uri && !signal.aborted) putPreviewCache(key, { uri }, generation);
        } catch (error) {
          if (!signal.aborted) reportException('LibraryPreview', 'prefetch', error);
        }
      }
    })();
    return () => controller.abort();
  }, [db, enabled, folder, generation, items, rootId]);
}

// Resolve each entry once. The list and the context preview share this data.
export function useLibraryPreview({ rootId, address, item, revision = 0, enabled = true, traceIndex }: PreviewSource): PreviewData {
  const db = useSQLiteContext();
  const { kind, stableIdentity, modifiedAt, sizeBytes } = item;
  const key = previewKey(rootId, address, item, revision);
  const generation = useSyncExternalStore(subscribePreviewCache, previewCacheGeneration, previewCacheGeneration);
  const [state, setState] = useState<PreviewData & { key: string; generation: number }>({ key, generation, ...(getPreviewCache(key) ?? { uri: null }) });

  useEffect(() => {
    if (!enabled) return;
    const known = getPreviewCache(key);
    if (known && (kind !== 'video' || !known.uri || known.durationMs !== undefined)) return;
    traceLibraryEvent('previewResolveStart', { index: traceIndex, itemKind: libraryTraceKind[kind] });
    const controller = new AbortController();
    const { signal } = controller;
    let settled = false;
    let resolved: PreviewData = { uri: null };
    const publish = (uri: string | null) => {
      if (signal.aborted) return;
      resolved = { uri };
      setState({ key, generation, ...resolved });
    };
    const picture = known ? Promise.resolve(known.uri)
      : resolvePreview(db, rootId, address, { kind, stableIdentity, modifiedAt, sizeBytes }, signal);
    // The picture shows first; a video's length follows it.
    void picture.then(publish).then(async () => {
      settled = true;
      if (kind !== 'video' || !stableIdentity || !resolved.uri || signal.aborted) return;
      putPreviewCache(key, resolved, generation);
      const durationMs = await getVideoDuration(rootId, address, stableIdentity, modifiedAt, sizeBytes)
        .catch((error) => { reportException('LibraryPreview', 'duration', error); return null; });
      if (signal.aborted) return;
      resolved = { ...resolved, durationMs };
      setState({ key, generation, ...resolved });
    }).then(() => {
      if (!signal.aborted) traceLibraryEvent('previewResolveEnd', { index: traceIndex, itemKind: libraryTraceKind[kind], ready: !!resolved.uri });
      if (!signal.aborted && resolved.uri) putPreviewCache(key, resolved, generation);
      else if (!signal.aborted) forgetPreview(key);
    }).catch((error) => { settled = true; if (!signal.aborted) reportException('LibraryPreview', 'preview', error); });
    return () => {
      if (!settled && !signal.aborted) traceLibraryEvent('previewResolveCancel', { index: traceIndex, itemKind: libraryTraceKind[kind] });
      controller.abort();
    };
  }, [address, db, enabled, generation, key, kind, modifiedAt, rootId, sizeBytes, stableIdentity, traceIndex]);

  // Until the replacement is ready, keep showing the previous picture instead of a blank.
  return peekPreviewCache(key) ?? (state.key === key && state.generation === generation ? state
    : lastPreview(key) ?? { uri: null });
}

type PreviewViewProps = {
  item: ScannedEntry;
  data: PreviewData;
  ratio?: number;
  photoLabel: string;
  videoLabel: string;
  selected?: boolean;
  reduceMotion?: boolean;
  /** Smaller corners for a picture drawn very small. */
  radius?: number;
  /** 0 in the list, above 0 while the item is lifted for its menu. */
  lift?: Animated.Value;
  grid?: boolean;
  /** Where the card already writes the times itself. */
  hideDuration?: boolean;
  onDisplayed?: () => void;
  displayVersion?: number;
  traceIndex?: number;
  /** Drawn over the picture while the item menu is open. */
  contents?: ReactNode;
  /** Follows the lift, so the contents give way to the thumbnail while it shrinks back. */
  contentsOpacity?: Animated.Value;
};

const displayedPictures = new Set<string>();

export function LibraryPreviewView({ item, data: { uri, durationMs }, ratio, selected = false, reduceMotion = true, onDisplayed, displayVersion, traceIndex, contents, contentsOpacity, lift, radius, grid, hideDuration }: PreviewViewProps) {
  const { colors } = useTheme();
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const [loadedUri, setLoadedUri] = useState<string | null>(null);
  const showImage = !!uri && failedUri !== uri;
  const itemKind = libraryTraceKind[item.kind];
  const check = useAppear(selected, reduceMotion, 260, 140, { bounce: true });
  const folderShape = grid && item.kind === 'folder' && !showImage;
  useEffect(() => {
    traceLibraryEvent('previewMount', { index: traceIndex, itemKind });
    return () => traceLibraryEvent('previewUnmount', { index: traceIndex, itemKind });
  }, [traceIndex, itemKind]);
  useEffect(() => {
    if (showImage && loadedUri === uri) onDisplayed?.();
  }, [showImage, loadedUri, uri, onDisplayed, displayVersion]);
  return (
    <Animated.View accessible={false} style={[styles.preview, { backgroundColor: folderShape && !contents ? 'transparent' : colors.card },
      // A chosen card steps back a little.
      grid && { transform: [{ scale: check.progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0.93] }) }] },
      grid && styles.gridPreview,
      ratio ? { aspectRatio: ratio, width: '100%' } : { width: 38, height: 38 },
      radius !== undefined && { borderRadius: radius }]}>
      {/* A picture shown before needs no icon behind it while a rebuilt row decodes it again. */}
      {(!showImage || (loadedUri !== uri && !displayedPictures.has(uri))) && <SymbolView name={folderShape ? 'folder.fill' : symbols[item.kind]} size={grid ? 28 : 20}
          style={folderShape && styles.folderShape} tintColor={folderShape ? colors.primary : colors.text} />}
      {/* Lifted, a folder without a cover is a plain card like any other. It follows the lift itself,
          which starts before the screen is drawn again. */}
      {folderShape && lift && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: colors.card,
        opacity: lift.interpolate({ inputRange: [0, 0.01], outputRange: [0, 1], extrapolate: 'clamp' }) }]} />}
      {showImage && <Image accessible={false} source={{ uri }} style={StyleSheet.absoluteFill} fadeDuration={0}
        onLoad={() => { traceLibraryEvent('previewImageLoad', { index: traceIndex, itemKind }); setLoadedUri(uri); displayedPictures.add(uri); }}
        onError={() => { traceLibraryEvent('previewImageError', { index: traceIndex, itemKind }); setFailedUri(uri); }} />}
      {item.kind === 'folder' && showImage && <View pointerEvents="none" style={[styles.folderBadge, { backgroundColor: colors.card }]}>
        <SymbolView name="folder.fill" size={14} tintColor={colors.text} />
      </View>}
      {grid && !hideDuration && item.kind === 'video' && !!durationMs && <View pointerEvents="none" style={styles.duration}>
        <Text style={styles.durationText}>{playbackTime(durationMs)}</Text>
      </View>}
      {!!contents && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: contentsOpacity ?? 1 }]}>
        {/* The thumbnail file keeps the picture's shape; only the frame crops it. */}
        {item.kind !== 'folder' && !!uri && <Image accessible={false} source={{ uri }} fadeDuration={0}
          resizeMode="contain" style={[StyleSheet.absoluteFill, { backgroundColor: colors.card }]} />}
        {contents}
      </Animated.View>}
      {selected && <View pointerEvents="none" style={[styles.selectionBorder, grid && styles.gridPreview, { borderColor: colors.primary }]} />}
      {check.mounted && <Animated.View pointerEvents="none" style={[styles.check, !grid && styles.smallCheck,
        { backgroundColor: colors.primary, transform: [{ scale: check.progress }] }]}>
        <SymbolView name="checkmark" size={grid ? 13 : 9} tintColor="#fff" />
      </Animated.View>}
    </Animated.View>
  );
}

export function LibraryPreview({ rootId, address, item, revision, enabled, ...view }: PreviewSource & Omit<PreviewViewProps, 'item' | 'data'>) {
  const data = useLibraryPreview({ rootId, address, item, revision, enabled });
  return <LibraryPreviewView item={item} data={data} {...view} />;
}

/** The contents of one item, with thumbnails for the entries of a folder. */
export function previewContents(rootId: string, address: string, item: ScannedEntry) {
  return <ContextContents rootId={rootId} address={address} item={item} tile={(path, entry) =>
    <LibraryPreview rootId={rootId} address={path} item={entry} ratio={1} radius={gridPreviewRadius} photoLabel="" videoLabel="" />} />;
}

const styles = StyleSheet.create({
  preview: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderRadius: 12 },
  gridPreview: { borderRadius: 2 },
  folderShape: { width: '56%', height: '56%' },
  duration: { position: 'absolute', right: 4, bottom: 4, borderRadius: 4, paddingHorizontal: 4, backgroundColor: 'rgba(0,0,0,0.6)' },
  durationText: { color: '#fff', fontSize: 11, fontVariant: ['tabular-nums'] },
  folderBadge: { position: 'absolute', left: 4, bottom: 4, borderRadius: 6, padding: 3 },
  check: { position: 'absolute', right: 5, bottom: 5, width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  smallCheck: { right: 2, bottom: 2, width: 15, height: 15, borderRadius: 8 },
  selectionBorder: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderWidth: 3, borderRadius: 12 },
});
