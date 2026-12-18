import { useEffect, useState } from 'react';
import { ScreenBackButton } from '../src/ScreenBackButton';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { ActionSheetIOS, ScrollView, Switch, Text, View } from 'react-native';

import { saveSetting } from '../src/database';
import { reportException } from '../src/diagnostics.ts';
import { useLabels } from '../src/labels';
import { historyLimits, limitHistory, playbackSwitches, readPlaybackSettings } from '../src/playbackSettings';
import { SettingsGroup, SettingsRow, ui } from '../src/ui';

export default function PlaybackSettings() {
  const { colors } = useTheme();
  const text = useLabels();
  const db = useSQLiteContext();
  const [settings, setSettings] = useState<Awaited<ReturnType<typeof readPlaybackSettings>>>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void readPlaybackSettings(db).then((next) => { if (active) setSettings(next); })
      .catch((error) => { reportException('playbackSettings', 'load', error); if (active) setFailed(true); });
    return () => { active = false; };
  }, [db]);

  function chooseHistoryLimit() {
    ActionSheetIOS.showActionSheetWithOptions({
      options: [...historyLimits.map(String), text.cancel], cancelButtonIndex: historyLimits.length,
    }, (choice) => {
      const limit = historyLimits[choice];
      if (!limit) return;
      void db.withExclusiveTransactionAsync(async (tx) => {
        await saveSetting(tx, 'historyLimit', limit);
        await limitHistory(tx, limit);
      }).then(() => { setFailed(false); setSettings((previous) => previous && { ...previous, historyLimit: limit }); })
        .catch((error) => { reportException('playbackSettings', 'historyLimit', error); setFailed(true); });
    });
  }

  return <ScrollView contentContainerStyle={{ padding: 24, gap: 12 }} style={{ backgroundColor: colors.background }}>
    <ScreenBackButton destination="/settings" label={text.settings} testID="playback.back" />
    <Text accessibilityRole="header" style={[ui.heading, { color: colors.text }]}>{text.playbackSettings}</Text>
    {settings && <SettingsGroup>
      {playbackSwitches.map((key) => <View key={key} style={{ minHeight: 48, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ color: colors.text, flexShrink: 1 }}>{text[key]}</Text>
        <Switch accessibilityLabel={text[key]} value={settings[key]} onValueChange={(value) => {
          void saveSetting(db, key, value).then(() => {
            setFailed(false);
            setSettings((previous) => previous && { ...previous, [key]: value });
          }).catch((error) => { reportException('playbackSettings', 'save', error); setFailed(true); });
        }} />
      </View>)}
      <SettingsRow symbol="clock" title={text.historyLimit} detail={String(settings.historyLimit)} onPress={chooseHistoryLimit} />
    </SettingsGroup>}
    {failed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.saveError}</Text>}
  </ScrollView>;
}
