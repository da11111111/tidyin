import type { CellRendererProps } from '@react-native/virtualized-lists';
import { createContext, useContext } from 'react';
import { StyleSheet, View } from 'react-native';

// FlatList groups grid items into rows. Raise the active row as well as the
// item within it so an enlarged preview can overlap neighbouring rows on iOS.
export const LibraryCellLayer = createContext<number | null>(null);

export function LibraryCell({ children, index, onFocusCapture, onLayout, style }: CellRendererProps<unknown>) {
  const activeRow = useContext(LibraryCellLayer);
  return <View collapsable={false} onFocusCapture={onFocusCapture} onLayout={onLayout}
    style={[style, activeRow === index && styles.active]}>{children}</View>;
}

const styles = StyleSheet.create({
  active: { position: 'relative', zIndex: 2, overflow: 'visible' },
});
