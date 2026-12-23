import { useTheme } from 'expo-router/react-navigation';
import { SymbolView } from 'expo-symbols';
import type { ReactNode } from 'react';
import { Animated, Pressable, Text, TextInput, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';

import type { useLabels } from './labels';
import { traceLibraryButton } from './libraryInteractionTrace';
import { libraryStyles as styles } from './libraryStyles';
import { IconButton, ui, HeaderLine } from './ui';
import { useAppear } from './useAppear';

/** The title row: the name with the status card, or the search field. */
export function LibraryHeader({ status, text, searchOpen, setSearchOpen, query, setQuery, setNotice, addOpen, setAddOpen, loading, reduceMotion }: {
  status: { card: ReactNode; header: { onLayout: (event: LayoutChangeEvent) => void } };
  text: ReturnType<typeof useLabels>;
  searchOpen: boolean;
  setSearchOpen: (value: boolean) => void;
  query: string;
  setQuery: (value: string) => void;
  setNotice: (value: string) => void;
  addOpen: boolean;
  setAddOpen: (value: boolean | ((current: boolean) => boolean)) => void;
  loading: boolean;
  reduceMotion: boolean;
}) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  // The field stretches from the search button. A margin cannot use the native driver.
  const { mounted: searching, progress } = useAppear(searchOpen, reduceMotion, 260, 200, { native: false });
  return (
    <View style={styles.header} {...status.header}>
      <HeaderLine />
      {searching ? <>
        <Animated.View style={[styles.searchBar, { backgroundColor: colors.card, opacity: progress,
          marginLeft: progress.interpolate({ inputRange: [0, 1], outputRange: [width * 0.6, 0] }) }]}>
          <SymbolView name="magnifyingglass" size={16} tintColor="#8E8E93" />
          <TextInput autoFocus value={query} onChangeText={(value) => { setQuery(value); setNotice(''); }}
            returnKeyType="search" clearButtonMode="always" autoCorrect={false} autoCapitalize="none"
            placeholder={text.search} placeholderTextColor="#8E8E93" accessibilityLabel={text.findInFolder}
            testID="library.search-field" style={[styles.searchInput, { color: colors.text }]} />
        </Animated.View>
        <Pressable accessibilityRole="button" testID="library.search-cancel" style={styles.searchCancel}
          onPress={traceLibraryButton('buttonSearch', () => { setQuery(''); setSearchOpen(false); })}>
          <Text style={{ color: colors.primary, fontSize: 16 }}>{text.cancel}</Text>
        </Pressable>
      </> : <>
        <Text accessibilityRole="header" testID="screen.library" style={[ui.heading, styles.brand, { color: colors.text }]}>
          tidyin
        </Text>
        {status.card}
        <View style={{ flex: 1 }} />
        <IconButton symbol="magnifyingglass" label={text.search} onPress={traceLibraryButton('buttonSearch', () => {
          setAddOpen(false);
          setSearchOpen(true);
        })} />
        <IconButton symbol={addOpen ? 'xmark' : 'plus'} label={addOpen ? text.cancel : text.add}
          onPress={traceLibraryButton('buttonAdd', () => setAddOpen((value) => !value))} disabled={loading} />
      </>}
    </View>
  );
}
