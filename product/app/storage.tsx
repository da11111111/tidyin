import { useCallback, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { ActionSheetIOS, Alert, ScrollView, StyleSheet, Text } from 'react-native';
import { ActionButton as Button, ui } from '../src/ui';
import { ScreenBackButton } from '../src/ScreenBackButton';

import { reportException } from '../src/diagnostics';
import { useLabels } from '../src/labels';
import { useLanguage } from '../src/language';
import { activeRootId, storageStats } from '../src/rootFiles';
import { useStorage } from '../src/storage';
import { formatBytes } from '../src/storageFormat';
import { cacheLimits, cacheQualities, indexedStorage } from '../src/storageSettings';

export default function Storage() {
  const db = useSQLiteContext();
  const router = useRouter();
  const { colors } = useTheme();
  const text = useLabels();
  const { language } = useLanguage();
  const { preference, ready, pending, failed, update, clear } = useStorage();
  const [usage, setUsage] = useState<{ total: number; free: number; cache: number; media: number; trash: number }>();
  const [loadFailed, setLoadFailed] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const [device, root] = await Promise.all([storageStats(), activeRootId()]);
      if (!device) throw new Error('Device storage unavailable');
      const indexed = root ? await indexedStorage(db, root) : { media: 0, trash: 0 };
      setUsage({ ...device, ...indexed });
      setLoadFailed(false);
    } catch (error) {
      reportException('storage', 'refresh', error);
      setLoadFailed(true);
    }
  }, [db]);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));
  const qualityLabels = [text.qualityLow, text.qualityBalanced, text.qualityHigh];
  function chooseLimit() {
    ActionSheetIOS.showActionSheetWithOptions({
      options: [...cacheLimits.map((n) => formatBytes(n * 1_000_000, language)), text.cancel],
      cancelButtonIndex: cacheLimits.length,
    }, (index) => { const limit = cacheLimits[index]; if (limit) void update({ ...preference, limit }).then(refresh); });
  }
  function chooseQuality() {
    ActionSheetIOS.showActionSheetWithOptions({
      options: [...qualityLabels, text.cancel], cancelButtonIndex: cacheQualities.length,
    }, (index) => { const quality = cacheQualities[index]; if (quality) void update({ ...preference, quality }).then(refresh); });
  }
  return <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.page}>
    <ScreenBackButton destination="/settings" label={text.settings} testID="storage.back" />
    <Text accessibilityRole="header" style={[ui.heading, { color: colors.text }]}>{text.storage}</Text>
    {usage && !loadFailed && <>
      <Text style={{ color: colors.text }}>{text.deviceStorage}: {formatBytes(usage.total, language)}</Text>
      <Text style={{ color: colors.text }}>{text.availableSpace}: {formatBytes(usage.free, language)}</Text>
      <Text style={{ color: colors.text }}>{text.indexedStorage} · {text.mediaStorage}: {formatBytes(usage.media, language)}</Text>
      <Text style={{ color: colors.text }}>{text.indexedStorage} · {text.trashStorage}: {formatBytes(usage.trash, language)}</Text>
      <Text style={{ color: colors.text }}>{text.cache}: {formatBytes(usage.cache, language)}</Text>
    </>}
    {loadFailed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.storageError}</Text>}
    <Button title={text.retry} onPress={() => { void refresh(); }} />
    <Button title={`${text.cacheLimit} · ${formatBytes(preference.limit * 1_000_000, language)}`}
      disabled={!ready || pending} onPress={chooseLimit} />
    <Button title={`${text.cacheQuality} · ${qualityLabels[cacheQualities.indexOf(preference.quality)]}`}
      disabled={!ready || pending} onPress={chooseQuality} />
    <Button title={text.clearCache} color={colors.notification} disabled={!ready || pending} onPress={() => Alert.alert(text.clearCache, text.confirmClearCache, [
      { text: text.cancel, style: 'cancel' },
      { text: text.clearCache, style: 'destructive', onPress: () => { void clear().then(refresh); } },
    ])} />
    {failed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.storageError}</Text>}
    <Button title={text.largeFiles} testID="storage.large-files" onPress={() => router.push('/large-files')} />
  </ScrollView>;
}
const styles = StyleSheet.create({ page: { padding: 16, gap: 12 } });
