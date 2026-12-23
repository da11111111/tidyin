import { useTheme } from 'expo-router/react-navigation';
import { SymbolView } from 'expo-symbols';
import type { RefObject } from 'react';
import { Pressable, View, type HostInstance } from 'react-native';

import type { useLabels } from './labels';
import { traceLibraryButton } from './libraryInteractionTrace';
import { libraryStyles as styles } from './libraryStyles';
import { descendantAccessibilityLabel } from './rootFiles';
import { IconButton } from './ui';

/** Select, the books below this folder, sort order and grid size. */
export function LibraryToolbar({ text, language, selectable, selected, toggleSelecting, descendantsOffered, showDescendants,
  toggleDescendants, sortButton, gridButton, chooseSort, chooseGrid }: {
  text: ReturnType<typeof useLabels>;
  language: Parameters<typeof descendantAccessibilityLabel>[0];
  selectable: boolean;
  selected: boolean;
  toggleSelecting: () => void;
  descendantsOffered: boolean;
  showDescendants: boolean;
  toggleDescendants: () => void;
  sortButton: RefObject<HostInstance | null>;
  gridButton: RefObject<HostInstance | null>;
  chooseSort: () => void;
  chooseGrid: () => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.fileRow}>
      {selectable && <IconButton symbol={selected ? 'xmark' : 'checkmark.square'}
        label={selected ? text.cancel : text.select} selected={selected} style={styles.toolbarButton}
        onPress={traceLibraryButton('buttonSelect', () => { toggleSelecting(); })} />}
      {descendantsOffered && (
        <Pressable accessibilityRole="switch" accessibilityLabel={descendantAccessibilityLabel(language) ?? text.showDescendants}
          accessibilityState={{ checked: showDescendants }}
          testID="library.descendants-toggle" style={styles.toolbarButton}
          onPress={traceLibraryButton('buttonDescendants', () => {
            toggleDescendants();
          })}>
          <SymbolView name={showDescendants ? 'book' : 'book.closed'} size={24}
            tintColor={showDescendants ? colors.primary : colors.text} />
        </Pressable>
      )}
      <View ref={sortButton} collapsable={false}>
        <IconButton symbol="arrow.up.arrow.down" label={text.sort} style={styles.toolbarButton} onPress={() => traceLibraryButton('buttonSort', () => chooseSort())()} />
      </View>
      <View ref={gridButton} collapsable={false}>
        <IconButton symbol="square.grid.2x2" label={text.grid} style={styles.toolbarButton} testID="library.layout" onPress={() => traceLibraryButton('buttonGrid', () => chooseGrid())()} />
      </View>
    </View>
  );
}
