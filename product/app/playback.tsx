import { useEffect, useState } from 'react';
import { ScreenBackButton } from '../src/ScreenBackButton';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { ScrollView, Text, View } from 'react-native';

import { saveSetting } from '../src/database';
import { reportException } from '../src/diagnostics.ts';
import { useLabels } from '../src/labels';
import { playbackSwitches, readPlaybackSettings } from '../src/playbackSettings';
import { SettingsGroup, SwitchRow, ui, HeaderLine } from '../src/ui';
import { libraryStyles } from '../src/libraryStyles';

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

  return <View style={{ flex: 1, backgroundColor: colors.background }}>
    <View style={ui.screenTop}>
      <View style={libraryStyles.noticeHeader}>
        <HeaderLine />
        <ScreenBackButton destination="/settings" label={text.settings} testID="playback.back" />
        <Text accessibilityRole="header" style={[ui.heading, { color: colors.text }]}>{text.playbackSettings}</Text>
      </View>
    </View>
    <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 24, gap: 12 }} style={{ backgroundColor: colors.background }}>
      {settings && <SettingsGroup>
        {playbackSwitches.map((key) => <SwitchRow key={key} title={text[key]} value={settings[key]} onChange={(value) => {
          void saveSetting(db, key, value).then(() => {
            setFailed(false);
            setSettings((previous) => previous && { ...previous, [key]: value });
          }).catch((error) => { reportException('playbackSettings', 'save', error); setFailed(true); });
        }} />)}
      </SettingsGroup>}
      {failed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.saveError}</Text>}
    </ScrollView>
  </View>;
}
