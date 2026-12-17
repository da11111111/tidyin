import { Tabs } from 'expo-router';
import { SQLiteProvider } from 'expo-sqlite';

import { AppearanceProvider } from '../src/appearance';
import { migrate } from '../src/database';
import { LanguageProvider } from '../src/language';
import { useLabels } from '../src/labels';
import { TrashMaintenance } from '../src/TrashMaintenance';
import { StorageProvider } from '../src/storage';
import { SecurityProvider } from '../src/security';

export default function RootLayout() {
  return (
    <SQLiteProvider databaseName="tidyin.db" onInit={migrate}>
      <LanguageProvider><AppearanceProvider><SecurityProvider><StorageProvider><TabLayout /></StorageProvider></SecurityProvider></AppearanceProvider></LanguageProvider>
    </SQLiteProvider>
  );
}

function TabLayout() {
  const text = useLabels();

  return (
    <>
        <TrashMaintenance />
        <Tabs>
          <Tabs.Screen name="index" options={{ title: text.library, tabBarButtonTestID: 'tab.library' }} />
          <Tabs.Screen name="favorites" options={{ title: text.favorites, tabBarButtonTestID: 'tab.favorites' }} />
          <Tabs.Screen name="history" options={{ title: text.history, tabBarButtonTestID: 'tab.history' }} />
          <Tabs.Screen name="settings" options={{ title: text.settings, tabBarButtonTestID: 'tab.settings' }} />
          <Tabs.Screen name="trash" options={{ title: text.trash, href: null }} />
          <Tabs.Screen name="storage" options={{ title: text.storage, href: null }} />
          <Tabs.Screen name="large-files" options={{ title: text.largeFiles, href: null }} />
          <Tabs.Screen name="security" options={{ title: text.security, href: null }} />
        </Tabs>
    </>
  );
}
