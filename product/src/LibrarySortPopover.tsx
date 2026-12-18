import type { Dispatch, SetStateAction } from 'react';
import { useTheme } from 'expo-router/react-navigation';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AnchoredPopover, type PopoverAnchor } from './AnchoredPopover';
import type { useLabels } from './labels';
import type { ListingOrder, SortField } from './libraryOrder';
import type { FileKind } from './scanPlan';

type Props = {
  anchor: PopoverAnchor;
  text: ReturnType<typeof useLabels>;
  order: ListingOrder;
  setOrder: Dispatch<SetStateAction<ListingOrder>>;
  filter: FileKind | 'all';
  setFilter: (filter: FileKind | 'all') => void;
  foldersOnly: boolean;
  onClose: () => void;
};

export function LibrarySortPopover({ anchor, text, order, setOrder, filter, setFilter, foldersOnly, onClose }: Props) {
  const { colors, dark } = useTheme();
  const fields: { field: SortField; title: string }[] = [
    { field: 'addedAt', title: text.sortAdded }, { field: 'modifiedAt', title: text.sortModified },
    { field: 'name', title: text.sortName }, { field: 'sizeBytes', title: text.sortSize },
  ];
  const filters: (FileKind | 'all')[] = foldersOnly ? ['all', 'folder'] : ['all', 'folder', 'video', 'photo', 'archive', 'other'];
  function choice(label: string, active: boolean, onPress: () => void, key: string) {
    return <Pressable key={key} testID={`library.sort.option.${key}`} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress}
      style={[styles.choice, { backgroundColor: active ? (dark ? '#264666' : '#D3E6FC') : 'transparent' }]}>
      <Text style={[styles.choiceText, { color: colors.text }]}>{label}</Text>
    </Pressable>;
  }
  return <AnchoredPopover anchor={anchor} title={text.sortDisplay} dismissLabel={text.cancel}
    closeTestID="library.sort.close" onClose={onClose} estimatedHeight={280}>
          <View style={styles.row}>{fields.map(({ field, title }) => choice(title, order.field === field,
            () => setOrder((current) => ({ ...current, field })), field))}</View>
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <View style={styles.row}>{[false, true].map((descending) => choice(descending ? text.descending : text.ascending,
            order.descending === descending, () => setOrder((current) => ({ ...current, descending })), String(descending)))}</View>
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <View style={styles.row}>{filters.map((kind) => choice(text[kind], filter === kind, () => setFilter(kind), kind))}</View>
          <Pressable accessibilityRole="switch" accessibilityState={{ checked: order.foldersFirst }}
            onPress={() => setOrder((current) => ({ ...current, foldersFirst: !current.foldersFirst }))} style={styles.switchRow}>
            <Text style={{ color: colors.text }}>{order.foldersFirst ? '✓ ' : ''}{text.foldersFirst}</Text>
          </Pressable>
  </AnchoredPopover>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  choice: { flexGrow: 1, minWidth: 54, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 10, paddingHorizontal: 5 },
  choiceText: { fontSize: 14, fontWeight: '500' },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 8 },
  switchRow: { minHeight: 38, justifyContent: 'center', paddingHorizontal: 5 },
});
