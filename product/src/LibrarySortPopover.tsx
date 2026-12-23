import type { Dispatch, SetStateAction } from 'react';
import { useTheme } from 'expo-router/react-navigation';
import { SymbolView } from 'expo-symbols';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { AnchoredPopover, type PopoverAnchor } from './AnchoredPopover';
import type { useLabels } from './labels';
import type { ListingOrder, SortField } from './libraryOrder';
import type { FileKind } from './scanPlan';

type Props = {
  anchor: PopoverAnchor | null;
  reduceMotion: boolean;
  text: ReturnType<typeof useLabels>;
  order: ListingOrder;
  setOrder: Dispatch<SetStateAction<ListingOrder>>;
  filter: FileKind | 'all';
  setFilter: (filter: FileKind | 'all') => void;
  onClose: () => void;
};

// ALL and etc stay as words: no symbol says either one.
const kindSymbols = { all: null, folder: 'folder', video: 'video', photo: 'photo', archive: 'archivebox', other: null } as const;

export function LibrarySortPopover({ anchor, reduceMotion, text, order, setOrder, filter, setFilter, onClose }: Props) {
  const { colors, dark } = useTheme();
  const fields: { field: SortField; title: string }[] = [
    { field: 'addedAt', title: text.sortAdded }, { field: 'modifiedAt', title: text.sortModified },
    { field: 'name', title: text.sortName }, { field: 'sizeBytes', title: text.sortSize },
  ];
  const filters: (FileKind | 'all')[] = ['all', 'folder', 'video', 'photo', 'archive', 'other'];
  const selectedBackground = dark ? '#264666' : '#D3E6FC';
  const divider = <View style={[styles.divider, { backgroundColor: colors.border }]} />;
  return <AnchoredPopover anchor={anchor} reduceMotion={reduceMotion} dismissLabel={text.cancel} closeTestID="library.sort.close"
    onClose={onClose} maxWidth={280} estimatedHeight={310}>
    <View style={styles.kinds}>{filters.map((kind) => {
      const active = filter === kind;
      const color = active ? colors.primary : colors.text;
      const symbol = kindSymbols[kind];
      return <Pressable key={kind} testID={`library.sort.option.${kind}`} accessibilityRole="button" accessibilityLabel={text[kind]}
        accessibilityState={{ selected: active }} onPress={() => setFilter(kind)}
        style={[styles.kind, active && { backgroundColor: selectedBackground }]}>
        {symbol ? <SymbolView name={symbol} size={20} tintColor={color} />
          : <Text style={[styles.kindText, { color }]}>{kind === 'all' ? 'ALL' : 'etc'}</Text>}
      </Pressable>;
    })}</View>
    {divider}
    {fields.map(({ field, title }) => {
      const active = order.field === field;
      return <Pressable key={field} testID={`library.sort.option.${field}`} accessibilityRole="button"
        accessibilityState={{ selected: active }}
        accessibilityValue={active ? { text: order.descending ? text.descending : text.ascending } : undefined}
        // Pressing the selected field again reverses the direction.
        onPress={() => setOrder((current) => current.field === field
          ? { ...current, descending: !current.descending } : { ...current, field })}
        style={[styles.line, active && { backgroundColor: selectedBackground }]}>
        <Text style={[styles.lineText, { color: active ? colors.primary : colors.text }]}>{title}</Text>
        {active && <SymbolView name={order.descending ? 'arrow.down' : 'arrow.up'} size={16} tintColor={colors.primary} />}
      </Pressable>;
    })}
    {divider}
    <View style={styles.line}>
      <Text style={[styles.lineText, { color: colors.text }]}>{text.foldersFirst}</Text>
      <Switch style={styles.switch} testID="library.sort.folders-first" accessibilityLabel={text.foldersFirst} value={order.foldersFirst}
        onValueChange={(foldersFirst) => setOrder((current) => ({ ...current, foldersFirst }))} />
    </View>
  </AnchoredPopover>;
}

const styles = StyleSheet.create({
  kinds: { flexDirection: 'row', justifyContent: 'space-between' },
  kind: { flex: 1, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  kindText: { fontSize: 14, fontWeight: '700' },
  line: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderRadius: 10, paddingHorizontal: 10 },
  lineText: { flex: 1, fontSize: 15, fontWeight: '500' },
  switch: { alignSelf: 'center' },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 6 },
});
