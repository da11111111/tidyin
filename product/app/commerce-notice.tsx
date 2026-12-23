import { useTheme } from 'expo-router/react-navigation';
import { useRouter } from 'expo-router';
import { ScrollView, Text, View } from 'react-native';

import { commerceNotice } from '../src/commerceNotice';
import { useLabels } from '../src/labels';
import { useLanguage } from '../src/language';
import { libraryStyles } from '../src/libraryStyles';
import { ScreenBackButton } from '../src/ScreenBackButton';
import { SettingsGroup, SettingsRow, ui, HeaderLine } from '../src/ui';

export default function CommerceNotice() {
  const text = useLabels();
  const { language } = useLanguage();
  const { colors } = useTheme();
  const router = useRouter();
  return <View style={{ flex: 1, backgroundColor: colors.background }}>
    <View style={ui.screenTop}>
      <View style={libraryStyles.noticeHeader}>
        <HeaderLine />
        <ScreenBackButton destination="/settings" label={text.settings} testID="commerceNotice.back" />
        <Text accessibilityRole="header" testID="screen.commerceNotice" style={[ui.heading, { color: colors.text }]}>{text.commerceNotice}</Text>
      </View>
    </View>
    <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16, gap: 12 }}>
      <SettingsGroup>
        {commerceNotice(language).map((item) => <View key={item.title} style={{ paddingHorizontal: 14, paddingVertical: 10, gap: 4 }}>
          <Text accessibilityRole="header" style={[ui.muted, { color: colors.text }]}>{item.title}</Text>
          <Text selectable style={{ color: colors.text }}>{item.body}</Text>
        </View>)}
      </SettingsGroup>
      <SettingsGroup>
        <SettingsRow symbol="envelope" title={text.contactUs} testID="commerceNotice.contact" onPress={() => router.push('/contact')} />
      </SettingsGroup>
    </ScrollView>
  </View>;
}
