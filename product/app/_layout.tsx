import { Tabs } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import { SQLiteProvider } from 'expo-sqlite';
import { useColorScheme } from 'react-native';

import { migrate } from '../src/database';
import { labels } from '../src/labels';

export default function RootLayout() {
  const theme = useColorScheme() === 'dark' ? DarkTheme : DefaultTheme;
  const text = labels();

  return (
    <SQLiteProvider databaseName="tidyin.db" onInit={migrate}>
      <ThemeProvider value={theme}>
        <Tabs>
          <Tabs.Screen name="index" options={{ title: text.library }} />
          <Tabs.Screen name="favorites" options={{ title: text.favorites }} />
          <Tabs.Screen name="history" options={{ title: text.history }} />
          <Tabs.Screen name="settings" options={{ title: text.settings }} />
        </Tabs>
      </ThemeProvider>
    </SQLiteProvider>
  );
}
