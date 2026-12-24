import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useFocusEffect } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import type { SQLiteDatabase } from 'expo-sqlite';
import { Pressable, Text, useWindowDimensions, View, type HostInstance } from 'react-native';

import type { PopoverAnchor } from './AnchoredPopover';
import { readSetting, saveSetting } from './database';
import { contextLongPressDelay } from './contextMenuLayout';
import { reportException } from './diagnostics.ts';
import type { useLabels } from './labels';
import { useLibraryContextOverlay, useLiftedPicture } from './LibraryContextOverlay';
import type { LibraryMenuAction } from './libraryEntryActions';
import { gridColumns, LibraryGridPopover, type GridColumns } from './LibraryGridPopover';
import { LibraryPreview, previewContents } from './LibraryPreview';
import { libraryStyles } from './libraryStyles';
import type { ScannedEntry } from './scanPlan';
import { IconButton } from './ui';
import { useLibraryContextMenu } from './useLibraryContextMenu';
import { useLibraryListScroll } from './useLibraryListScroll';
import { useReduceMotion } from './useReduceMotion';

/** The library's column setting, with its button, for the screens that share the grid. */
export function useGridColumns(db: SQLiteDatabase, text: ReturnType<typeof useLabels>, onError: () => void) {
  const [columns, setColumns] = useState<GridColumns>(3);
  const [anchor, setAnchor] = useState<PopoverAnchor | null>(null);
  const button = useRef<HostInstance>(null);
  const reduceMotion = useReduceMotion();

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
      <LibraryGridPopover anchor={anchor} reduceMotion={reduceMotion} text={text} columns={columns} onSelect={select} onClose={() => setAnchor(null)} />
    </View>,
  };
}

const rootPath: readonly string[] = [];

/** What the library's long-press menu needs from a grid: scroll locks and visibility. */
export function useMediaMenuList<Item>(columns: GridColumns) {
  const list = useLibraryListScroll<Item>();
  const { cancel } = useLibraryContextOverlay();
  useFocusEffect(useCallback(() => () => cancel(), [cancel]));
  const { resetScrollPosition, onListScroll, settleScrollPosition, onListScrollEndDrag, onListMomentumScrollEnd } = list;
  useLayoutEffect(() => { resetScrollPosition(); }, [columns, resetScrollPosition]);
  return {
    card: list,
    frame: { ref: list.listViewportRef, onLayout: list.onListLayout, collapsable: false },
    list: {
      ref: list.listRef,
      scrollEnabled: !list.contextMenuOpen,
      scrollEventThrottle: 16,
      viewabilityConfig: list.viewabilityConfig,
      onViewableItemsChanged: list.onViewableItemsChanged,
      onScroll: (event: Parameters<typeof onListScroll>[1]) => onListScroll(rootPath, event),
      onScrollBeginDrag: list.onListScrollBeginDrag,
      onScrollEndDrag: (event: Parameters<typeof onListScroll>[1]) => { settleScrollPosition(rootPath, event); onListScrollEndDrag(); },
      onMomentumScrollBegin: list.onListMomentumScrollBegin,
      onMomentumScrollEnd: (event: Parameters<typeof onListScroll>[1]) => { settleScrollPosition(rootPath, event); onListMomentumScrollEnd(); },
    },
  };
}

/** One card, sized and labelled like a library card, with the library's long-press menu. */
export function MediaCard({ rootId, address, item, columns, text, disabled, onPress, actions, onAction, menu, index, value, children }: {
  rootId: string; address: string; item: Pick<ScannedEntry, 'name' | 'kind' | 'stableIdentity' | 'displayName'>;
  columns: GridColumns; text: ReturnType<typeof useLabels>; disabled?: boolean;
  onPress: () => void; actions: LibraryMenuAction[]; onAction: (id: LibraryMenuAction['id']) => void;
  menu: Pick<ReturnType<typeof useLibraryListScroll>, 'listViewportRef' | 'listGeometryRevision' | 'pendingPresses'
    | 'setContextMenuOpen'>; index: number;
  /** What the drawing on the picture says, read with the name. */
  value?: string;
  /** Drawn along the bottom of the picture. */
  children?: ReactNode;
}) {
  const { colors, dark } = useTheme();
  const { width, height } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const name = item.displayName || item.name;
  const { expanded, lifted, presented, overlayId, contentsFade, entryRef, onContextLongPress, onPressIn, onPressMove, onPressOut, runPressAction, openContextMenu } =
    useLibraryContextMenu({
      loading: !!disabled, selected: false, listingStatus: 'complete', width, windowHeight: height, reduceMotion,
      listViewportRef: menu.listViewportRef, listGeometryRevision: menu.listGeometryRevision, pendingPresses: menu.pendingPresses,
      previewIndex: index, setContextMenuOpen: menu.setContextMenuOpen,
      actions, executeAction: onAction, dark, colors, cancelLabel: text.cancel,
    });
  const picture = (copy: boolean) => <>
    <LibraryPreview rootId={rootId} address={address} item={item}
      ratio={1} grid hideDuration={!!children} photoLabel={text.photo} videoLabel={text.video} lifted={copy}
      contentsOpacity={contentsFade} contents={copy && expanded ? previewContents(rootId, address, item as ScannedEntry) : undefined} />
    {children}
  </>;
  useLiftedPicture(overlayId, presented ? picture(true) : null);
  return <View collapsable={false} style={[{ width: (width - 8) / columns }, libraryStyles.gridCell]}>
    <View collapsable={false}>
      <Pressable accessibilityRole="button" accessibilityLabel={name} accessibilityValue={value ? { text: value } : undefined}
        disabled={disabled} delayLongPress={contextLongPressDelay}
        onPressIn={onPressIn} onPressMove={onPressMove} onPressOut={onPressOut} onLongPress={onContextLongPress}
        onPress={() => runPressAction(onPress)}
        accessibilityActions={[{ name: 'menu', label: text.itemActions }]}
        onAccessibilityAction={({ nativeEvent }) => { if (nativeEvent.actionName === 'menu') openContextMenu(entryRef.current); }}>
        <View ref={entryRef} collapsable={false} style={lifted && { opacity: 0 }}>{picture(false)}</View>
        <Text numberOfLines={1} style={[libraryStyles.itemLabel, libraryStyles.gridItemLabel, { color: colors.text }]}>{name}</Text>
      </Pressable>
    </View>
  </View>;
}
