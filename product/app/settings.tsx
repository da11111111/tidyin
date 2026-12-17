import { reportException } from '../src/diagnostics.ts';
import { useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { ActionSheetIOS, Button, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { useAppearance } from '../src/appearance';
import { saveSetting, themePreferences } from '../src/database';
import { useLabels } from '../src/labels';
import { historyLimits, limitHistory, playbackSwitches, readPlaybackSettings } from '../src/playbackSettings';

export default function Screen() {
  const text = useLabels();
  const { colors } = useTheme();
  const { preference, pending, failed, update } = useAppearance();
  const db = useSQLiteContext();
  const router = useRouter();
  const [settings, setSettings] = useState<Awaited<ReturnType<typeof readPlaybackSettings>>>();
  const [playbackError, setPlaybackError] = useState(false);
  useEffect(() => {
    let active = true;
    void readPlaybackSettings(db).then((next) => { if (active) setSettings(next); })
      .catch((error) => { reportException('settings', 'load', error); if (active) setPlaybackError(true); });
    return () => { active = false; };
  }, [db]);

  function setHistoryLimit() {
    ActionSheetIOS.showActionSheetWithOptions({
      options: [...historyLimits.map(String), text.cancel], cancelButtonIndex: historyLimits.length,
    }, (choice) => {
      const limit = historyLimits[choice];
      if (!limit) return;
      void db.withExclusiveTransactionAsync(async (tx) => {
        await saveSetting(tx, 'historyLimit', limit);
        await limitHistory(tx, limit);
      }).then(() => setSettings((previous) => previous && { ...previous, historyLimit: limit }))
        .catch((error) => { reportException('settings', 'historyLimit', error); return setPlaybackError(true); });
    });
  }

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={styles.content}
    >
      <Text accessibilityRole="header" testID="screen.settings" style={[styles.heading, { color: colors.text }]}>
        {text.appearance}
      </Text>
      {themePreferences.map((choice) => {
        const selected = preference === choice;
        return (
          <Pressable
            key={choice}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected, disabled: pending }}
            testID={`theme.option.${choice}${selected ? '.selected' : ''}`}
            disabled={pending}
            onPress={() => { void update(choice); }}
            style={[styles.option, { borderColor: selected ? colors.primary : colors.border }]}
          >
            <Text style={{ color: colors.text }}>{text[choice]}</Text>
            {selected && <Text style={{ color: colors.primary }}>✓</Text>}
          </Pressable>
        );
      })}
      {failed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.saveError}</Text>}
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>{text.playbackSettings}</Text>
      {settings && playbackSwitches.map((key) => (
        <View key={key} style={styles.switchRow}>
          <Text style={{ color: colors.text }}>{text[key]}</Text>
          <Switch accessibilityLabel={text[key]} value={settings[key]} onValueChange={(value) => {
            void saveSetting(db, key, value)
              .then(() => setSettings((previous) => previous && { ...previous, [key]: value }))
              .catch((error) => { reportException('settings', 'playback', error); return setPlaybackError(true); });
          }} />
        </View>
      ))}
      {settings && <Button title={`${text.historyLimit} ${settings.historyLimit}`} onPress={setHistoryLimit} />}
      {playbackError && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.saveError}</Text>}
      <Button title={text.trash} testID="settings.trash" onPress={() => router.push('/trash')} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 24, gap: 12 },
  heading: { fontSize: 24, fontWeight: '600' },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  option: {
    minHeight: 48, padding: 12, borderWidth: 1, borderRadius: 8,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
});
