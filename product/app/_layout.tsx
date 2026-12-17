import { Tabs } from 'expo-router';
import { SQLiteProvider } from 'expo-sqlite';

import { AppearanceProvider } from '../src/appearance';
import { migrate } from '../src/database';
import { useLabels } from '../src/labels';
import { TrashMaintenance } from '../src/TrashMaintenance';

export default function RootLayout() {
  const text = useLabels();

  return (
    <SQLiteProvider databaseName="tidyin.db" onInit={migrate}>
      <AppearanceProvider>
        <TrashMaintenance />
        <Tabs>
          <Tabs.Screen name="index" options={{ title: text.library, tabBarButtonTestID: 'tab.library' }} />
          <Tabs.Screen name="favorites" options={{ title: text.favorites, tabBarButtonTestID: 'tab.favorites' }} />
          <Tabs.Screen name="history" options={{ title: text.history, tabBarButtonTestID: 'tab.history' }} />
          <Tabs.Screen name="settings" options={{ title: text.settings, tabBarButtonTestID: 'tab.settings' }} />
          <Tabs.Screen name="trash" options={{ title: text.trash, href: null }} />
        </Tabs>
      </AppearanceProvider>
    </SQLiteProvider>
  );
}
