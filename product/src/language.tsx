import { useLocales } from 'expo-localization';
import { useSQLiteContext } from 'expo-sqlite';
import { createContext, type PropsWithChildren, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Button, Text, View } from 'react-native';

import { readSetting, saveSetting } from './database';
import { reportException } from './diagnostics';
import { type Language, labelsFor, languageFrom } from './localization';

type LanguageContextValue = {
  language: Language;
  pending: boolean;
  failed: boolean;
  update: (language: Language) => Promise<void>;
};
const LanguageContext = createContext<LanguageContextValue | null>(null);

export function useLanguage() {
  const value = useContext(LanguageContext);
  if (!value) throw new Error('Language context is missing');
  return value;
}

export function LanguageProvider({ children }: PropsWithChildren) {
  const db = useSQLiteContext();
  const deviceLanguage: Language = useLocales()[0]?.languageCode === 'ja' ? 'ja' : 'en';
  const [language, setLanguage] = useState<Language | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const writing = useRef(false);
  useEffect(() => {
    let active = true;
    void readSetting(db, 'language').then((value) => {
      if (active) setLanguage(languageFrom(value) ?? deviceLanguage);
    }).catch((error) => {
      reportException('language', 'read', error);
      if (active) setReadFailed(true);
    });
    return () => { active = false; };
  }, [db, deviceLanguage, attempt]);
  const update = useCallback(async (next: Language) => {
    if (writing.current || next === language) return;
    writing.current = true;
    setPending(true);
    setFailed(false);
    try {
      await saveSetting(db, 'language', next);
      setLanguage(next);
    } catch (error) {
      reportException('language', 'save', error);
      setFailed(true);
    } finally {
      writing.current = false;
      setPending(false);
    }
  }, [db, language]);
  if (!language) {
    const text = labelsFor(deviceLanguage);
    return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
      {readFailed ? <>
        <Text accessibilityRole="alert">{text.readError}</Text>
        <Button title={text.retry} onPress={() => { setReadFailed(false); setAttempt((n) => n + 1); }} />
      </> : <ActivityIndicator />}
    </View>;
  }
  return <LanguageContext.Provider value={{ language, pending, failed, update }}>{children}</LanguageContext.Provider>;
}
