import { reportException } from './diagnostics.ts';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { Image, StyleSheet, Text, View } from 'react-native';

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
};
// Resolve each entry once. The list and the context preview share this data.
export function useLibraryPreview({ rootId, address, item, revision = 0, enabled = true }: PreviewSource): PreviewData {
  const db = useSQLiteContext();
  const { kind, stableIdentity, modifiedAt, sizeBytes } = item;
  const key = JSON.stringify([rootId, address, kind, stableIdentity, modifiedAt, sizeBytes, revision]);
  const generation = useSyncExternalStore(subscribePreviewCache, previewCacheGeneration, previewCacheGeneration);
  const [state, setState] = useState<PreviewData & { key: string; generation: number }>({ key, generation, ...(getPreviewCache(key) ?? { uri: null }) });

  useEffect(() => {
    if (!enabled) return;
    if (getPreviewCache(key)) return;
    const controller = new AbortController();
    const { signal } = controller;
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
        if (manual) publish({ uri: 'data:image/jpeg;base64,' + manual });
        const album = await readAlbum((path) => readPreviewDirectory(db, rootId, path, signal), rootId, address.split('/'), signal, (photos, videos) => {
          publish({ counts: { photos, videos } });
        }, !!manual);
        if (signal.aborted || manual || !album?.item.stableIdentity) return;
        const { item, parent } = album;
        const thumbnail = await requestThumbnail([rootId, [...parent, item.name].join('/'), album.item.stableIdentity, item.kind === 'video', 0, item.modifiedAt, item.sizeBytes], signal);
        publish({ uri: thumbnail });
      } else if (stableIdentity && (kind === 'photo' || kind === 'video')) {
        const thumbnail = await requestThumbnail([rootId, address, stableIdentity, kind === 'video', 0, modifiedAt, sizeBytes], signal);
        publish({ uri: thumbnail });
      }
    }
    void resolve().then(() => {
      if (!signal.aborted && (resolved.uri || resolved.counts)) putPreviewCache(key, resolved, generation);
    }).catch((error) => { if (!signal.aborted) reportException('LibraryPreview', 'preview', error); });
    return () => controller.abort();
  }, [address, db, enabled, generation, key, kind, modifiedAt, rootId, sizeBytes, stableIdentity]);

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
};

export function LibraryPreviewView({ item, data: { uri, counts }, ratio, photoLabel, videoLabel, selected = false, onDisplayed, displayVersion }: PreviewViewProps) {
  const { colors } = useTheme();
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const [loadedUri, setLoadedUri] = useState<string | null>(null);
  const showImage = !!uri && failedUri !== uri;
  useEffect(() => {
    if (showImage && loadedUri === uri) onDisplayed?.();
  }, [showImage, loadedUri, uri, onDisplayed, displayVersion]);
  return (
    <View accessible={false} style={[styles.preview, { backgroundColor: colors.card },
      ratio ? { aspectRatio: ratio, width: '100%' } : { width: 38, height: 38 }]}>
      {(!showImage || loadedUri !== uri) && <SymbolView name={symbols[item.kind]} size={20} tintColor={colors.text} />}
      {showImage && <Image accessible={false} source={{ uri }} style={StyleSheet.absoluteFill} fadeDuration={0}
        onLoad={() => { setLoadedUri(uri); }} onError={() => { setFailedUri(uri); }} />}
      {counts && <Text style={[styles.count, { color: colors.text, backgroundColor: colors.card }]}
        accessibilityLabel={`${photoLabel} ${counts.photos}, ${videoLabel} ${counts.videos}`}>
        {`${counts.photos}/${counts.videos}`}
      </Text>}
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
  count: { position: 'absolute', bottom: 0, right: 0, fontSize: 10, paddingHorizontal: 2 },
  selectionBorder: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderWidth: 3, borderRadius: 12 },
});
