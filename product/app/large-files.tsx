import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { ScreenBackButton } from '../src/ScreenBackButton';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { FlatList, Text, View } from 'react-native';
import { ActionButton as Button, ui } from '../src/ui';

import { reportException } from '../src/diagnostics';
import { useLabels } from '../src/labels';
import { useLanguage } from '../src/language';
import { activeRootId } from '../src/rootFiles';
import { formatBytes } from '../src/storageFormat';
import { largeFiles } from '../src/storageSettings';

type Row = Awaited<ReturnType<typeof largeFiles>>[number];
export default function LargeFiles() {
  const db = useSQLiteContext();
  const { colors } = useTheme();
  const text = useLabels();
  const { language } = useLanguage();
  const [rows, setRows] = useState<Row[]>([]);
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const root = useRef<string | null>(null);
  const busy = useRef(false);
  const offset = useRef(0);
  const generation = useRef(0);
  useFocusEffect(useCallback(() => {
    let active = true;
    const current = ++generation.current;
    void (async () => {
      const scope = await activeRootId();
      const page = scope ? await largeFiles(db, scope, 0) : [];
      if (active && current === generation.current) {
        root.current = scope; offset.current = page.length; busy.current = false;
        setRows(page); setMore(page.length === 50); setFailed(false);
      }
    })().catch((error) => { reportException('largeFiles', 'load', error); if (active) setFailed(true); });
    return () => { active = false; generation.current++; };
  }, [db]));
  function next() {
    if (!root.current || !more || busy.current) return;
    busy.current = true;
    const current = generation.current;
    void largeFiles(db, root.current, offset.current).then((page) => {
      if (current !== generation.current) return;
      offset.current += page.length;
      setRows((previous) => [...previous, ...page.filter((item) => !previous.some((row) => row.id === item.id))]);
      setMore(page.length === 50);
    }).catch((error) => { reportException('largeFiles', 'next', error); if (current === generation.current) setFailed(true); })
      .finally(() => { if (current === generation.current) busy.current = false; });
  }
  return <View style={{ flex: 1, padding: 24, gap: 12, backgroundColor: colors.background }}>
    <ScreenBackButton destination="/settings" label={text.settings} testID="largeFiles.back" />
    <Text accessibilityRole="header" style={[ui.heading, { color: colors.text }]}>{text.largeFiles}</Text>
    {failed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.storageError}</Text>}
    <FlatList data={rows} keyExtractor={(item) => item.id} renderItem={({ item }) =>
      <View style={{ paddingVertical: 8 }}><Text style={{ color: colors.text }}>{item.name}</Text>
        <Text style={{ color: colors.text }}>{formatBytes(item.size, language)}</Text></View>}
      ListFooterComponent={more ? <Button title={text.more} onPress={next} /> : undefined} />
  </View>;
}
