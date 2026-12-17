import { reportException } from './diagnostics.ts';
import { createContext, type PropsWithChildren, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { ActivityIndicator, Button, StatusBar, StyleSheet, Text, useColorScheme, View } from 'react-native';

import { readTheme, saveTheme, type ThemePreference } from './database';
import { useLabels } from './labels';

type Appearance = {
  preference: ThemePreference;
  pending: boolean;
  failed: boolean;
  update: (preference: ThemePreference) => Promise<void>;
};

const AppearanceContext = createContext<Appearance | null>(null);
const lightTheme = { ...DefaultTheme, colors: { ...DefaultTheme.colors,
  primary: '#0878E8', background: '#F7F7F9', card: '#FFFFFF', text: '#17181B', border: '#D9DADE', notification: '#C73535' } };
const darkTheme = { ...DarkTheme, colors: { ...DarkTheme.colors,
  primary: '#66ACFF', background: '#111216', card: '#222328', text: '#F3F3F5', border: '#383940', notification: '#FF6969' } };

export function useAppearance() {
  const appearance = useContext(AppearanceContext);
  if (!appearance) throw new Error('Appearance context is missing');
  return appearance;
}

export function AppearanceProvider({ children }: PropsWithChildren) {
  const db = useSQLiteContext();
  const text = useLabels();
  const osDark = useColorScheme() === 'dark';
  const [preference, setPreference] = useState<ThemePreference | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const writeInProgress = useRef(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    readTheme(db).then(
      (next) => { if (active) setPreference(next); },
      () => { if (active) setReadFailed(true); },
    );
    return () => { active = false; };
  }, [db, loadAttempt]);

  const update = useCallback(async (next: ThemePreference) => {
    if (writeInProgress.current || next === preference) return;
    writeInProgress.current = true;
    setPending(true);
    setFailed(false);
    try {
      await saveTheme(db, next);
      setPreference(next);
    } catch (error) { reportException('appearance', 'theme', error);
      setFailed(true);
    } finally {
      writeInProgress.current = false;
      setPending(false);
    }
  }, [db, preference]);

  const theme = preference === 'dark' || ((preference === 'system' || !preference) && osDark)
    ? darkTheme
    : lightTheme;

  return (
    <ThemeProvider value={theme}>
      <StatusBar barStyle={theme.dark ? 'light-content' : 'dark-content'} />
      {preference === null ? (
        <View style={[styles.status, { backgroundColor: theme.colors.background }]}>
          {readFailed ? (
            <>
              <Text accessibilityRole="alert" style={{ color: theme.colors.text }}>{text.readError}</Text>
              <Button title={text.retry} onPress={() => {
                setReadFailed(false);
                setLoadAttempt((attempt) => attempt + 1);
              }} />
            </>
          ) : <ActivityIndicator />}
        </View>
      ) : (
        <AppearanceContext.Provider value={{ preference, pending, failed, update }}>
          {children}
        </AppearanceContext.Provider>
      )}
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  status: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
});
