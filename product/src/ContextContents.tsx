import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { reportException } from './diagnostics.ts';
import { currentIdentity } from './fileIdentity.ts';
import { folderPreviewCapacity, folderPreviewEntries } from './folderPreview.ts';
import { LivePreview, livePreviewSupported } from './livePreview';
import { readPreviewDirectory } from './previewDirectory';
import { observeFile } from './rootFiles';
import type { ScannedEntry } from './scanPlan';

type Props = {
  rootId: string; address: string; item: ScannedEntry;
  /** Draws the thumbnail of one entry inside the folder. */
  tile: (address: string, item: ScannedEntry) => ReactNode;
};

/** Fills the lifted thumbnail while the item menu is open: a folder's entries, the
 * original photo, or the video playing. Until then the thumbnail stays visible. */
export function ContextContents(props: Props) {
  if (props.item.kind === 'folder') return <FolderContents {...props} />;
  if (props.item.kind !== 'photo' && props.item.kind !== 'video') return null;
  return <Original {...props} />;
}

function FolderContents({ rootId, address, tile }: Props) {
  const db = useSQLiteContext();
  const { colors } = useTheme();
  const [entries, setEntries] = useState<readonly ScannedEntry[]>([]);
  const [capacity, setCapacity] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void readPreviewDirectory(db, rootId, address.split('/'), controller.signal).then((listing) => {
      if (!controller.signal.aborted && listing.status === 'complete') setEntries(listing.entries);
    }).catch((error) => { if (!controller.signal.aborted) reportException('LibraryPreview', 'contents', error); });
    return () => controller.abort();
  }, [address, db, rootId]);
  const { shown, rest } = folderPreviewEntries(entries, capacity);
  // The frame stays see-through until its size says how many tiles it holds.
  return <View pointerEvents="none" onLayout={({ nativeEvent: { layout } }) => setCapacity(folderPreviewCapacity(layout.width, layout.height))}
    style={[StyleSheet.absoluteFill, styles.folder, !!shown.length && { backgroundColor: colors.card }]}>
    {shown.map((entry) => <View key={entry.name} style={styles.tile}>{tile(`${address}/${entry.name}`, entry)}</View>)}
    {shown.length > 0 && rest > 0 && <Text style={[styles.rest, { color: colors.text }]}>+{rest}</Text>}
  </View>;
}

function Original({ rootId, address, item }: Props) {
  const { colors } = useTheme();
  const [identity, setIdentity] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    if (!livePreviewSupported || !item.stableIdentity) return;
    void currentIdentity(item.stableIdentity, () => observeFile(rootId, address))
      .then((next) => { if (active) setIdentity(next); })
      .catch((error) => { reportException('LibraryPreview', 'original', error); });
    return () => { active = false; };
  }, [address, item.stableIdentity, rootId]);
  if (!LivePreview || !identity) return null;
  return <LivePreview pointerEvents="none" style={StyleSheet.absoluteFill}
    source={{ rootId, path: address, identity, kind: item.kind, background: String(colors.card) }} />;
}

const styles = StyleSheet.create({
  folder: { flexDirection: 'row', flexWrap: 'wrap', alignContent: 'center', padding: 2 },
  tile: { width: '33.33%', padding: 1 },
  rest: { position: 'absolute', right: 4, bottom: 1, fontSize: 9 },
});
