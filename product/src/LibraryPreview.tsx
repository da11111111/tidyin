import { reportException } from './diagnostics.ts';
import { useEffect, useState } from 'react';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { Image, StyleSheet, Text, View } from 'react-native';

import { readAlbum } from './albumCover';
import { readAlbumCover } from './mediaIndex';
import { getThumbnail, readDirectory } from './rootFiles';
import type { FileKind, ScannedEntry } from './scanPlan';

const symbols: Record<FileKind, SFSymbol> = {
  folder: 'folder', photo: 'photo', video: 'play.rectangle', archive: 'archivebox', other: 'doc',
};

export function LibraryPreview({
  rootId, address, item, ratio, photoLabel, videoLabel,
}: {
  rootId: string;
  address: string;
  item: ScannedEntry;
  ratio?: number;
  photoLabel: string;
  videoLabel: string;
}) {
  const { colors } = useTheme();
  const db = useSQLiteContext();
  const { kind, stableIdentity, modifiedAt, sizeBytes } = item;
  const [uri, setUri] = useState<string | null>(null);
  const [counts, setCounts] = useState<{ photos: number; videos: number }>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function resolve() {
      if (kind === 'folder') {
        const manual = stableIdentity ? await readAlbumCover(db, rootId, address, stableIdentity).catch((error) => { reportException('LibraryPreview', 'readCover', error); return null; }) : null;
        if (signal.aborted) return;
        if (manual) setUri('data:image/jpeg;base64,' + manual);
        const album = await readAlbum(readDirectory, rootId, address.split('/'), signal, (photos, videos) => {
          if (!signal.aborted) setCounts({ photos, videos });
        });
        if (signal.aborted || manual || !album?.item.stableIdentity) return;
        const { item, parent } = album;
        const thumbnail = await getThumbnail(rootId, [...parent, item.name].join('/'), album.item.stableIdentity, item.kind === 'video');
        if (!signal.aborted) setUri(thumbnail);
      } else if (stableIdentity && (kind === 'photo' || kind === 'video')) {
        const thumbnail = await getThumbnail(rootId, address, stableIdentity, kind === 'video');
        if (!signal.aborted) setUri(thumbnail);
      }
    }
    void resolve().catch((error) => { reportException('LibraryPreview', 'preview', error);});
    return () => controller.abort();
  }, [address, db, kind, modifiedAt, rootId, sizeBytes, stableIdentity]);

  return (
    <View accessible={false} style={[styles.preview, { backgroundColor: colors.card },
      ratio ? { aspectRatio: ratio, width: '100%' } : { width: 38, height: 38 }]}>
      {uri
        ? <Image accessible={false} source={{ uri }} style={StyleSheet.absoluteFill} onError={() => setUri(null)} />
        : <SymbolView name={symbols[kind]} size={20} tintColor={colors.text} />}
      {counts && <Text style={[styles.count, { color: colors.text, backgroundColor: colors.card }]}
        accessibilityLabel={`${photoLabel} ${counts.photos}, ${videoLabel} ${counts.videos}`}>
        {`${counts.photos}/${counts.videos}`}
      </Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  preview: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderRadius: 12 },
  count: { position: 'absolute', bottom: 0, right: 0, fontSize: 10, paddingHorizontal: 2 },
});
