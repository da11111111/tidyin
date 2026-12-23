import { useTheme } from 'expo-router/react-navigation';
import { SymbolView } from 'expo-symbols';
import type { RefObject } from 'react';
import { Pressable, View, type HostInstance } from 'react-native';

import type { useLabels } from './labels';
import { traceLibraryButton } from './libraryInteractionTrace';
import { libraryStyles as styles } from './libraryStyles';
import { descendantAccessibilityLabel } from './rootFiles';
import { SlidingSlot } from './SlidingSlot';
import { IconButton } from './ui';

// As wide as a button, which is at least this.
const slotWidth = 36;

/** Select, the books below this folder, sort order and grid size. */
export function LibraryToolbar({ text, language, selectable, selected, toggleSelecting, descendantsOffered, showDescendants,
  toggleDescendants, sortButton, gridButton, chooseSort, chooseGrid, reduceMotion }: {
  reduceMotion: boolean;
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
      <SlidingSlot shown={selectable} width={slotWidth} reduceMotion={reduceMotion}>
        <IconButton symbol={selected ? 'xmark' : 'checkmark.square'}
          label={selected ? text.cancel : text.select} selected={selected} style={styles.toolbarButton}
          onPress={traceLibraryButton('buttonSelect', () => { toggleSelecting(); })} />
      </SlidingSlot>
      <SlidingSlot shown={descendantsOffered} width={slotWidth} reduceMotion={reduceMotion}>
        <Pressable accessibilityRole="switch" accessibilityLabel={descendantAccessibilityLabel(language) ?? text.showDescendants}
          accessibilityState={{ checked: showDescendants }}
          testID="library.descendants-toggle" style={styles.toolbarButton}
          onPress={traceLibraryButton('buttonDescendants', () => {
            toggleDescendants();
          })}>
          <SymbolView name={showDescendants ? 'book' : 'book.closed'} size={24}
            tintColor={showDescendants ? colors.primary : colors.text} />
        </Pressable>
      </SlidingSlot>
      <View ref={sortButton} collapsable={false}>
        <IconButton symbol="arrow.up.arrow.down" label={text.sort} style={styles.toolbarButton} onPress={() => traceLibraryButton('buttonSort', () => chooseSort())()} />
      </View>
      <View ref={gridButton} collapsable={false}>
        <IconButton symbol="square.grid.2x2" label={text.grid} style={styles.toolbarButton} testID="library.layout" onPress={() => traceLibraryButton('buttonGrid', () => chooseGrid())()} />
      </View>
    </View>
  );
}
