import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useFocusEffect } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { SymbolView } from 'expo-symbols';
import type { SQLiteDatabase } from 'expo-sqlite';
import { Pressable, Text, View, type HostInstance } from 'react-native';

import type { PopoverAnchor } from './AnchoredPopover';
import { readSetting, saveSetting } from './database';
import { reportException } from './diagnostics.ts';
import type { useLabels } from './labels';
import { gridColumns, LibraryGridPopover, type GridColumns } from './LibraryGridPopover';
import { LibraryPreview } from './LibraryPreview';
import { libraryStyles } from './libraryStyles';
import type { ScannedEntry } from './scanPlan';
import { IconButton } from './ui';

/** The library's column setting, with its button, for the screens that share the grid. */
export function useGridColumns(db: SQLiteDatabase, text: ReturnType<typeof useLabels>, onError: () => void) {
  const [columns, setColumns] = useState<GridColumns>(3);
  const [anchor, setAnchor] = useState<PopoverAnchor | null>(null);
  const button = useRef<HostInstance>(null);

  useFocusEffect(useCallback(() => {
    let active = true;
    void readSetting(db, 'libraryColumns').then((value) => {
      const saved = gridColumns.find((choice) => choice === value);
      if (active && saved) setColumns(saved);
    }).catch((error) => { reportException('index', 'readLayout', error); });
    return () => { active = false; setAnchor(null); };
  }, [db]));

  function select(next: GridColumns) {
    void saveSetting(db, 'libraryColumns', next).then(() => { setColumns(next); setAnchor(null); })
      .catch((error) => { reportException('index', 'saveLayout', error); onError(); });
  }

  return {
    columns,
    control: <View ref={button} collapsable={false}>
      <IconButton symbol="square.grid.2x2" label={text.grid} testID="grid.button"
        onPress={() => button.current?.measureInWindow((x, y, width, height) => setAnchor({ x, y, width, height }))} />
      {anchor && <LibraryGridPopover anchor={anchor} text={text} columns={columns} onSelect={select} onClose={() => setAnchor(null)} />}
    </View>,
  };
}

/** One card, sized and labelled like a library card. */
export function MediaCard({ rootId, address, item, columns, width, text, disabled, onPress, onActions, children }: {
  rootId: string; address: string; item: Pick<ScannedEntry, 'name' | 'kind' | 'stableIdentity' | 'displayName'>;
  columns: GridColumns; width: number; text: ReturnType<typeof useLabels>; disabled?: boolean;
  onPress: () => void; onActions: () => void;
  /** Drawn along the bottom of the picture. */
  children?: ReactNode;
}) {
  const { colors } = useTheme();
  const name = item.displayName || item.name;
  return <View style={{ width: (width - 8) / columns, padding: 2 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={name} disabled={disabled} onPress={onPress} onLongPress={onActions}>
      <View>
        <LibraryPreview rootId={rootId} address={address} item={item}
          ratio={columns === 2 ? 1.82 : columns === 3 ? 1.48 : 1} photoLabel={text.photo} videoLabel={text.video} />
        {children}
      </View>
      <Text numberOfLines={1} style={[libraryStyles.itemLabel, libraryStyles.gridItemLabel, { color: colors.text }]}>{name}</Text>
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel={text.itemActions} disabled={disabled} onPress={onActions}
      hitSlop={6} style={[libraryStyles.cardAction, { backgroundColor: colors.background }]}>
      <SymbolView name="ellipsis" size={16} tintColor={colors.text} />
    </Pressable>
  </View>;
}
