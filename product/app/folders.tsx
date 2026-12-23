import { useCallback, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { SymbolView } from 'expo-symbols';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { reportException } from '../src/diagnostics.ts';
import { FolderOptimizationModal } from '../src/FolderOptimizationModal';
import { useLabels } from '../src/labels';
import { activeRootId, folderHistory, isNetworkRoot, folderScreenAvailable, FolderFailure, openRecentFolder, removeRecentFolder, selectRoot, smbLastFailure, type RecentFolder } from '../src/rootFiles';
import { ScreenBackButton } from '../src/ScreenBackButton';
import { smbFailureText } from '../src/smbText';
import { SwipeToDelete } from '../src/SwipeToDelete';
import { SettingsGroup, SettingsRow, ui, HeaderLine } from '../src/ui';
import { useManagedFolderSwitch } from '../src/useManagedFolderSwitch';
import { libraryStyles } from '../src/libraryStyles';

export default function ManagedFolders() {
  const { colors } = useTheme();
  const text = useLabels();
  const router = useRouter();
  const folder = useManagedFolderSwitch();
  const [recent, setRecent] = useState<readonly RecentFolder[]>([]);
  const db = useSQLiteContext();
  // Read from the library's own record, so it shows even before the history does.
  const [currentName, setCurrentName] = useState('');
  // A share reached through the Files app looks like a folder on this device.
  const [currentNetwork, setCurrentNetwork] = useState(false);
  const load = useCallback(() => {
    void folderHistory().then(setRecent).catch((error) => { reportException('folders', 'history', error); });
    void (async () => {
      const root = await activeRootId();
      const row = root ? await db.getFirstAsync<{ label: string }>('SELECT label FROM roots WHERE id = ?;', root) : null;
      setCurrentName(row?.label ?? '');
      setCurrentNetwork(root ? await isNetworkRoot(root) : false);
    })().catch((error) => { reportException('folders', 'current', error); });
  }, [db]);
  const { clearFailure } = folder;
  useFocusEffect(useCallback(() => { clearFailure(); load(); }, [clearFailure, load]));

  const remove = (entry: RecentFolder) => {
    void removeRecentFolder(entry.id).then(load).catch((error) => { reportException('folders', 'remove', error); });
  };
  const edit = (entry: RecentFolder) => router.push({ pathname: '/smb', params: {
    server: entry.server, user: entry.user, share: entry.share, path: entry.path,
  } });

  async function open(entry: RecentFolder) {
    let failed: FolderFailure | null = null;
    await folder.switchFolder(async () => {
      try { return await openRecentFolder(entry.id); }
      catch (error) {
        if (error instanceof FolderFailure) failed = error;
        throw error;
      }
    }, entry.kind === 'smb' ? { server: entry.server ?? '', step: 'connect' } : undefined);
    // Shown once the progress window has gone: an alert over it would be closed together with it.
    const failure = failed;
    if (failure) setTimeout(() => offer(entry, failure), 500);
    load();
  }

  function offer(entry: RecentFolder, failure: FolderFailure) {
    const message = smbFailureText(failure, text);
    if (!message) return;
    Alert.alert(entry.label, message, [
      { text: text.smbRetry, onPress: () => { void open(entry); } },
      ...(entry.kind === 'smb' ? [{ text: text.smbEdit, onPress: () => edit(entry) }] : []),
      ...(failure.reason === 'localNetwork' ? [{ text: text.smbOpenSettings, onPress: () => { void Linking.openSettings(); } }] : []),
      { text: text.removeFromList, style: 'destructive' as const, onPress: () => remove(entry) },
      { text: text.close, style: 'cancel' as const },
    ]);
  }

  const current = recent.find((entry) => entry.active);
  const others = recent.filter((entry) => !entry.active);
  const shared = (entry?: RecentFolder) => entry ? entry.kind === 'smb' || !!entry.network : false;
  const detail = (entry: RecentFolder) => entry.kind === 'smb'
    ? [entry.server, entry.share, entry.path].filter(Boolean).join(' / ')
    : entry.network ? text.filesShare : text.onThisDevice;
  const lost = current?.kind === 'smb' ? smbLastFailure() : null;
  const currentShare = current?.kind === 'smb' || currentNetwork;
  const currentLabel = current?.label || currentName;
  const currentDetail = current?.kind === 'smb' ? detail(current) : currentNetwork ? text.filesShare : text.onThisDevice;
  const icon = (share: boolean) => <View style={[styles.icon, share
    ? { backgroundColor: `${String(colors.primary)}22` }
    : { borderColor: colors.border, borderWidth: 1 }]}>
    <SymbolView name={share ? 'server.rack' : 'folder'} size={19} tintColor={share ? colors.primary : colors.text} />
  </View>;
  const muted = [ui.muted, { color: colors.text, opacity: 0.7 }];

  return <View style={{ flex: 1, backgroundColor: colors.background }}>
    <View style={ui.screenTop}>
      <View style={libraryStyles.noticeHeader}>
        <HeaderLine />
        <ScreenBackButton destination="/settings" label={text.settings} testID="folders.back" />
        <Text accessibilityRole="header" style={[ui.heading, { color: colors.text }]}>{text.managedFolder}</Text>
      </View>
    </View>
    <ScrollView contentContainerStyle={styles.content} style={{ backgroundColor: colors.background }}>
      <FolderOptimizationModal progress={folder.optimization} title={text.optimizingFolder} checking={text.checkingFolder}
        cancelLabel={text.cancel} onCancel={folder.cancellable ? folder.cancel : undefined} />
      {!!currentLabel && <View accessible testID="folders.current" style={[styles.card, currentShare
        ? { backgroundColor: `${String(colors.primary)}1f` }
        : { backgroundColor: colors.card, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth }]}>
        <View style={[styles.cardIcon, { backgroundColor: colors.background }]}>
          <SymbolView name={currentShare ? 'server.rack' : 'folder'} size={25} tintColor={currentShare ? colors.primary : colors.text} />
        </View>
        <View style={styles.names}>
          <Text numberOfLines={1} style={{ color: colors.text, fontSize: 18, fontWeight: '600' }}>{currentLabel}</Text>
          <Text numberOfLines={1} style={muted}>{currentDetail}</Text>
          {current?.kind === 'smb' && <Text style={{ color: lost ? '#d70015' : '#248a3d', fontSize: 13 }}>
            ● {lost ? smbFailureText(lost, text) || text.smbNotConnected : text.smbConnected}
          </Text>}
        </View>
      </View>}
      {lost && current && <SettingsGroup>
        <SettingsRow symbol="arrow.clockwise" title={text.smbRetry} testID="folders.retry" onPress={() => { void open(current); }} />
      </SettingsGroup>}
      <Text accessibilityRole="header" style={[ui.heading, { color: colors.text }]}>{text.addFolder}</Text>
      <SettingsGroup>
        <SettingsRow symbol="folder.badge.plus" title={text.pickDeviceFolder} testID="folders.device"
          onPress={() => { void folder.switchFolder(selectRoot).then(load); }} />
        <SettingsRow symbol="server.rack" title={text.smbConnection} testID="folders.smb" onPress={() => router.push('/smb')} />
      </SettingsGroup>
      <Text accessibilityRole="header" style={[ui.heading, { color: colors.text }]}>{text.recentFolders}</Text>
      {currentLabel || others.length ? <SettingsGroup>
        {/* The folder in use leads the history. It is not removed by swiping. */}
        {!!currentLabel && <Pressable accessibilityRole="button" testID="folders.recent.current"
          accessibilityState={{ selected: true }} accessibilityLabel={`${currentLabel} ${currentDetail}`}
          onPress={() => { if (current) void open(current); else router.navigate('/'); }}
          style={({ pressed }) => [styles.row, { borderBottomColor: colors.border, opacity: pressed ? 0.65 : 1 }]}>
          {icon(currentShare)}
          <View style={styles.names}>
            <Text numberOfLines={1} style={{ color: colors.text, fontSize: 16 }}>{currentLabel}</Text>
            <Text numberOfLines={1} style={muted}>{currentDetail}</Text>
          </View>
          <SymbolView name="checkmark" size={17} tintColor={colors.primary} />
        </Pressable>}
        {others.map((entry) => <SwipeToDelete key={entry.id} label={text.delete} onDelete={() => remove(entry)}>
          <Pressable accessibilityRole="button" testID="folders.recent"
          accessibilityLabel={`${entry.label} ${detail(entry)}`}
          onPress={() => { void open(entry); }}
          accessibilityActions={[{ name: 'delete', label: text.removeFromList }]}
          onAccessibilityAction={() => remove(entry)}
          style={({ pressed }) => [styles.row, { borderBottomColor: colors.border, opacity: pressed ? 0.65 : 1 }]}>
          {icon(shared(entry))}
          <View style={styles.names}>
            <Text numberOfLines={1} style={{ color: colors.text, fontSize: 16 }}>{entry.label}</Text>
            <Text numberOfLines={1} style={muted}>{detail(entry)}</Text>
          </View>
          </Pressable>
        </SwipeToDelete>)}
      </SettingsGroup> : <Text style={{ color: colors.text }}>
        {folderScreenAvailable() ? text.noRecentFolders : text.smbNeedsUpdate}
      </Text>}
      {folder.failure && !!smbFailureText(folder.failure, text) && <Text accessibilityRole="alert" style={{ color: colors.text }}>
        {smbFailureText(folder.failure, text)}
      </Text>}
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 24, gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 8, minHeight: 52,
    borderBottomWidth: StyleSheet.hairlineWidth },
  names: { flex: 1 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14 },
  cardIcon: { width: 46, height: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  icon: { width: 34, height: 34, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
});
