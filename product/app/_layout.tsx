import { Tabs } from 'expo-router';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { useTheme } from 'expo-router/react-navigation';
import type { ColorValue } from 'react-native';
import { SQLiteProvider, type SQLiteDatabase } from 'expo-sqlite';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { AppearanceProvider } from '../src/appearance';
import { migrate } from '../src/database';
import { waitWhenBusy } from '../src/databaseBusy';
import { LanguageProvider } from '../src/language';
import { useLabels } from '../src/labels';
import { LibraryContextOverlayProvider } from '../src/LibraryContextOverlay';
import { TrashMaintenance } from '../src/TrashMaintenance';
import { StorageProvider } from '../src/storage';
import { SecurityProvider } from '../src/security';
import { MonetizationProvider } from '../src/monetization';
import { installRuntimeDiagnostics } from '../src/runtimeDiagnostics';

installRuntimeDiagnostics();

async function openDatabase(db: SQLiteDatabase) {
  waitWhenBusy(db);
  await migrate(db);
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
    <SQLiteProvider databaseName="tidyin.db" onInit={openDatabase}>
      <LanguageProvider><AppearanceProvider><SecurityProvider><MonetizationProvider><StorageProvider><TabLayout /></StorageProvider></MonetizationProvider></SecurityProvider></AppearanceProvider></LanguageProvider>
    </SQLiteProvider>
    </GestureHandlerRootView>
  );
}

function TabLayout() {
  const text = useLabels();
  const { colors } = useTheme();
  const { top } = useSafeAreaInsets();
  const icon = (name: SFSymbol) => function TabIcon({ color }: { color: ColorValue }) {
    return <SymbolView name={name} size={22} tintColor={color} />;
  };

  return (
    <LibraryContextOverlayProvider>
        <TrashMaintenance />
        <Tabs screenOptions={{ headerShown: false, sceneStyle: { paddingTop: top, backgroundColor: colors.background },
          tabBarActiveTintColor: colors.primary,
          tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.border } }}>
          <Tabs.Screen name="index" options={{ title: text.library, tabBarButtonTestID: 'tab.library', tabBarIcon: icon('photo.on.rectangle') }} />
          <Tabs.Screen name="favorites" options={{ title: text.favorites, tabBarButtonTestID: 'tab.favorites', tabBarIcon: icon('star') }} />
          <Tabs.Screen name="history" options={{ title: text.history, tabBarButtonTestID: 'tab.history', tabBarIcon: icon('clock') }} />
          <Tabs.Screen name="settings" options={{ title: text.settings, tabBarButtonTestID: 'tab.settings', tabBarIcon: icon('gearshape') }} />
          <Tabs.Screen name="trash" options={{ title: text.trash, href: null, tabBarStyle: { display: 'none' } }} />
          <Tabs.Screen name="storage" options={{ title: text.storage, href: null, tabBarStyle: { display: 'none' } }} />
          <Tabs.Screen name="large-files" options={{ title: text.largeFiles, href: null, tabBarStyle: { display: 'none' } }} />
          <Tabs.Screen name="contact" options={{ title: text.contactUs, href: null, tabBarStyle: { display: 'none' } }} />
          <Tabs.Screen name="commerce-notice" options={{ title: text.commerceNotice, href: null, tabBarStyle: { display: 'none' } }} />
          <Tabs.Screen name="security" options={{ title: text.security, href: null, tabBarStyle: { display: 'none' } }} />
          <Tabs.Screen name="playback" options={{ title: text.playbackSettings, href: null, tabBarStyle: { display: 'none' } }} />
        </Tabs>
    </LibraryContextOverlayProvider>
  );
}
