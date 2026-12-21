import { reportException } from './diagnostics.ts';
import { libraryTraceKind, traceLibraryEvent } from './libraryInteractionTrace';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { Image, StyleSheet, View } from 'react-native';

import { readAlbum } from './albumCover';
import { readPreviewDirectory } from './previewDirectory';
import { getPreviewCache, peekPreviewCache, previewCacheGeneration, putPreviewCache, subscribePreviewCache, type PreviewData } from './previewCache';
import { readAlbumCover } from './mediaIndex';
import { getThumbnail } from './rootFiles';
import { createThumbnailRequests } from './thumbnailRequests';
import type { FileKind, ScannedEntry } from './scanPlan';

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
// Resolve each entry once. The list and the context preview share this data.
export function useLibraryPreview({ rootId, address, item, revision = 0, enabled = true, traceIndex }: PreviewSource): PreviewData {
  const db = useSQLiteContext();
  const { kind, stableIdentity, modifiedAt, sizeBytes } = item;
  const key = JSON.stringify([rootId, address, kind, stableIdentity, modifiedAt, sizeBytes, revision]);
  const generation = useSyncExternalStore(subscribePreviewCache, previewCacheGeneration, previewCacheGeneration);
  const [state, setState] = useState<PreviewData & { key: string; generation: number }>({ key, generation, ...(getPreviewCache(key) ?? { uri: null }) });

  useEffect(() => {
    if (!enabled) return;
    if (getPreviewCache(key)) return;
    traceLibraryEvent('previewResolveStart', { index: traceIndex, itemKind: libraryTraceKind[kind] });
    const controller = new AbortController();
    const { signal } = controller;
    let settled = false;
    let resolved: PreviewData = { uri: null };
    const publish = (patch: Partial<PreviewData>) => {
      if (signal.aborted) return;
      resolved = { ...resolved, ...patch };
      setState({ key, generation, ...resolved });
    };
    async function resolve() {
      if (kind === 'folder') {
        const manual = stableIdentity ? await readAlbumCover(db, rootId, address, stableIdentity).catch((error) => { reportException('LibraryPreview', 'readCover', error); return null; }) : null;
        if (signal.aborted) return;
        if (manual) {
          publish({ uri: 'data:image/jpeg;base64,' + manual });
          return;
        }
        const album = await readAlbum((path) => readPreviewDirectory(db, rootId, path, signal),
          rootId, address.split('/'), signal, () => {});
        if (signal.aborted || !album?.item.stableIdentity) return;
        const { item, parent } = album;
        const thumbnail = await requestThumbnail([rootId, [...parent, item.name].join('/'), album.item.stableIdentity, item.kind === 'video', 0, item.modifiedAt, item.sizeBytes], signal);
        publish({ uri: thumbnail });
      } else if (stableIdentity && (kind === 'photo' || kind === 'video')) {
        const thumbnail = await requestThumbnail([rootId, address, stableIdentity, kind === 'video', 0, modifiedAt, sizeBytes], signal);
        publish({ uri: thumbnail });
      }
    }
    void resolve().then(() => {
      settled = true;
      if (!signal.aborted) traceLibraryEvent('previewResolveEnd', { index: traceIndex, itemKind: libraryTraceKind[kind], ready: !!resolved.uri });
      if (!signal.aborted && (resolved.uri || resolved.counts)) putPreviewCache(key, resolved, generation);
    }).catch((error) => { settled = true; if (!signal.aborted) reportException('LibraryPreview', 'preview', error); });
    return () => {
      if (!settled && !signal.aborted) traceLibraryEvent('previewResolveCancel', { index: traceIndex, itemKind: libraryTraceKind[kind] });
      controller.abort();
    };
  }, [address, db, enabled, generation, key, kind, modifiedAt, rootId, sizeBytes, stableIdentity, traceIndex]);

  return peekPreviewCache(key) ?? (state.key === key && state.generation === generation ? state : { uri: null });
}

type PreviewViewProps = {
  item: ScannedEntry;
  data: PreviewData;
  ratio?: number;
  photoLabel: string;
  videoLabel: string;
  selected?: boolean;
  onDisplayed?: () => void;
  displayVersion?: number;
  traceIndex?: number;
};

export function LibraryPreviewView({ item, data: { uri }, ratio, selected = false, onDisplayed, displayVersion, traceIndex }: PreviewViewProps) {
  const { colors } = useTheme();
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const [loadedUri, setLoadedUri] = useState<string | null>(null);
  const showImage = !!uri && failedUri !== uri;
  const itemKind = libraryTraceKind[item.kind];
  useEffect(() => {
    traceLibraryEvent('previewMount', { index: traceIndex, itemKind });
    return () => traceLibraryEvent('previewUnmount', { index: traceIndex, itemKind });
  }, [traceIndex, itemKind]);
  useEffect(() => {
    if (showImage && loadedUri === uri) onDisplayed?.();
  }, [showImage, loadedUri, uri, onDisplayed, displayVersion]);
  return (
    <View accessible={false} style={[styles.preview, { backgroundColor: colors.card },
      ratio ? { aspectRatio: ratio, width: '100%' } : { width: 38, height: 38 }]}>
      {(!showImage || loadedUri !== uri) && <SymbolView name={symbols[item.kind]} size={20} tintColor={colors.text} />}
      {showImage && <Image accessible={false} source={{ uri }} style={StyleSheet.absoluteFill} fadeDuration={0}
        onLoad={() => { traceLibraryEvent('previewImageLoad', { index: traceIndex, itemKind }); setLoadedUri(uri); }}
        onError={() => { traceLibraryEvent('previewImageError', { index: traceIndex, itemKind }); setFailedUri(uri); }} />}
      {item.kind === 'folder' && showImage && <View pointerEvents="none" style={[styles.folderBadge, { backgroundColor: colors.card }]}>
        <SymbolView name="folder.fill" size={14} tintColor={colors.text} />
      </View>}
      {selected && <View pointerEvents="none" style={[styles.selectionBorder, { borderColor: colors.primary }]} />}
    </View>
  );
}

export function LibraryPreview({ rootId, address, item, revision, enabled, ...view }: PreviewSource & Omit<PreviewViewProps, 'item' | 'data'>) {
  const data = useLibraryPreview({ rootId, address, item, revision, enabled });
  return <LibraryPreviewView item={item} data={data} {...view} />;
}

const styles = StyleSheet.create({
  preview: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderRadius: 12 },
  folderBadge: { position: 'absolute', left: 4, bottom: 4, borderRadius: 6, padding: 3 },
  selectionBorder: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderWidth: 3, borderRadius: 12 },
});
