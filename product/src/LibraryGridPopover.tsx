import { useTheme } from 'expo-router/react-navigation';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AnchoredPopover, type PopoverAnchor } from './AnchoredPopover';
import type { useLabels } from './labels';

export const gridColumns = [2, 3, 4] as const;
export type GridColumns = typeof gridColumns[number];

export function LibraryGridPopover({ anchor, text, columns, onSelect, onClose }: {
  anchor: PopoverAnchor; text: ReturnType<typeof useLabels>; columns: GridColumns;
  onSelect: (columns: GridColumns) => void; onClose: () => void;
}) {
  const { colors, dark } = useTheme();
  return <AnchoredPopover anchor={anchor} title={text.grid} dismissLabel={text.cancel}
    closeTestID="library.grid.close" onClose={onClose} maxWidth={260} estimatedHeight={130}>
    <View style={styles.row}>{gridColumns.map((count) => {
      const active = columns === count;
      const size = (24 - (count - 1) * 2) / count;
      return <Pressable key={count} testID={`library.grid.${count}`} accessibilityRole="button"
        accessibilityLabel={text.gridColumns(count)} accessibilityState={{ selected: active }} onPress={() => onSelect(count)}
        style={[styles.option, { backgroundColor: active ? (dark ? '#264666' : '#D3E6FC') : 'transparent' }]}>
        <View accessible={false} style={styles.tiles}>
          {Array.from({ length: count * count }, (_, index) => <View key={index}
            style={{ width: size, height: size, borderRadius: 1, backgroundColor: active ? colors.primary : colors.text }} />)}
        </View>
        <Text style={{ color: colors.text, fontSize: 15 }}>{text.gridColumns(count)}</Text>
      </Pressable>;
    })}</View>
  </AnchoredPopover>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 6 },
  option: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 72, borderRadius: 12 },
  tiles: { width: 24, height: 24, flexDirection: 'row', flexWrap: 'wrap', gap: 2 },
});
