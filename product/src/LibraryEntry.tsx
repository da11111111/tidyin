import { useLayoutEffect, useRef } from 'react';
import { traceLibraryEvent } from './libraryInteractionTrace';
import type { useTheme } from 'expo-router/react-navigation';
import { Animated, Pressable, Text, View, type HostInstance } from 'react-native';

import { useLibraryContextMenu } from './useLibraryContextMenu';
import { useAttentionPulse } from './useAttentionPulse';
import { useCellMotion } from './useCellMotion';
import { isLeaving } from './hideEntries';
import type { Reflow } from './reflow';
import { createLibraryEntryActions, type LibraryEntryActionsContext, type LibraryEntryItem } from './libraryEntryActions';
import { LibraryPreviewView, previewContents, useLibraryPreview } from './LibraryPreview';
import { contextLongPressDelay } from './contextMenuLayout';
import type { useLabels } from './labels';
import { libraryStyles as styles } from './libraryStyles';
import type { PendingLibraryPresses } from './pendingLibraryPress';
import type { ZipSelection } from './zipSelection';
import { useLiftedPicture } from './LibraryContextOverlay';
import type { GridColumns } from './LibraryGridPopover';

type Entry = LibraryEntryItem;
export type LibraryEntryPresentationContext = {
  expand: boolean;
  selected: readonly ZipSelection[] | null;
  selectedPaths: ReadonlySet<string>;
  loading: boolean;
  currentColumns: GridColumns;
  colors: ReturnType<typeof useTheme>['colors'];
  dark: boolean;
  reduceMotion: boolean;
  reflow: Reflow;
  /** Entries shrinking away before they leave the list. */
  fading: ReadonlySet<string> | null;
  /** Waiting for a new name: it cannot be opened under either until it has it. */
  renaming: ReadonlyMap<string, string> | null;
  width: number;
  windowHeight: number;
  listViewportRef: { current: HostInstance | null };
  listGeometryRevision: { current: number };
  previewIndex: number;
  previewVisible: boolean;
  setContextMenuOpen: (owner: symbol, open: boolean) => void;
  pendingPresses: PendingLibraryPresses;
  text: ReturnType<typeof useLabels>;
  thumbnailDisplayed: () => void;
  measurementVersion: number;
  closeSearch: () => void;
  /** Set while searching: shows a result in the folder that holds it. */
  reveal?: (parent: readonly string[], name: string) => void;
  /** Marked for a moment after "open folder" from another screen. */
  highlighted?: boolean;
  load: (path: readonly string[], selecting?: boolean) => Promise<void>;
};
export type LibraryEntryContext = LibraryEntryPresentationContext & LibraryEntryActionsContext;

export function LibraryEntry({ item, ctx }: { item: Entry; ctx: LibraryEntryContext }) {
  const { path, selected, selectedPaths, loading, listing, currentColumns, colors, dark, reduceMotion,
    width, windowHeight, listViewportRef, listGeometryRevision, previewIndex, previewVisible,
    setContextMenuOpen, pendingPresses, text, load, thumbnailDisplayed, measurementVersion } = ctx;
  const { canEdit, actions, executeAction, playMedia } = createLibraryEntryActions(item, ctx);
  const folder = item.kind === 'folder';
  const parent = 'parentPath' in item ? item.parentPath : path;
  const address = [...parent, item.name].join('/');
  const displayParent = 'parentDisplayPath' in item ? item.parentDisplayPath ?? parent : parent;
  const prefix = 'parentPath' in item ? displayParent.slice(path.length) : [];
  const mediaKind = item.kind === 'photo' || item.kind === 'video' ? item.kind : null;
  const previewEnabled = listing.status === 'complete';
  const previewData = useLibraryPreview({
    rootId: listing.status === 'complete' ? listing.rootId : '', address, item,
    enabled: previewEnabled && previewVisible, traceIndex: previewIndex,
  });
  const displayedPreview = previewData;
  const label = (
    <Text numberOfLines={1} testID={mediaKind ? undefined : `library.item.${item.name}`}
      style={[styles.itemLabel, styles.gridItemLabel, { color: colors.text }]}>
      {prefix.length > 0 && <Text style={{ color: dark ? '#A3A3A3' : '#737373' }}>{prefix.join('/') + '/'}</Text>}
      {item.displayName || item.name}
    </Text>
  );
  const closed = loading || !!ctx.renaming?.has(address);
  const marked = selectedPaths.has([...parent, item.name].join('/'));
  const selectionTap = useRef<{ start: number; expected: boolean; token: number } | null>(null);
  const selectionSequence = useRef(0);
  useLayoutEffect(() => {
    const tap = selectionTap.current;
    if (!tap || !!marked !== tap.expected || !selected) return;
    traceLibraryEvent('itemPress', { index: previewIndex, token: tap.token, selected: !!marked,
      active: false, duration: performance.now() - tap.start });
    selectionTap.current = null;
  }, [marked, selected, previewIndex]);

  const { expanded, lifted, presented, overlayId, contentsFade, entryRef, onContextLongPress, onPressIn, onPressMove, onPressOut, runPressAction, openContextMenu } = useLibraryContextMenu({
    loading, selected: !!selected, listingStatus: listing.status,
    width, windowHeight, reduceMotion, listViewportRef, listGeometryRevision, previewIndex,
    setContextMenuOpen, pendingPresses, actions, executeAction, dark, colors, cancelLabel: text.cancel,
  });
  const preview = previewEnabled ? (
    <LibraryPreviewView item={item} data={displayedPreview}
      onDisplayed={previewVisible ? thumbnailDisplayed : undefined} displayVersion={measurementVersion}
      ratio={1} grid photoLabel={text.photo} videoLabel={text.video}
      selected={!!selected && !!marked} reduceMotion={reduceMotion} traceIndex={previewIndex} />
  ) : null;
  // The copy that rises over the screen for the menu; it can show what the item holds.
  useLiftedPicture(overlayId, presented && previewEnabled ? (
    <LibraryPreviewView item={item} data={displayedPreview} lifted
      ratio={1} grid photoLabel={text.photo} videoLabel={text.video}
      contentsOpacity={contentsFade} contents={expanded && listing.status === 'complete' ? previewContents(listing.rootId, address, item) : undefined} />
  ) : null);
  const animatedPreview = preview && (
    <View ref={entryRef} collapsable={false} style={[{ width: '100%' }, lifted && { opacity: 0 }]}>
      {preview}
    </View>
  );
  const selecting = !!selected;
  const pulse = useAttentionPulse(!!ctx.highlighted, reduceMotion, 1.12);
  const entry = (
    <Pressable accessibilityRole={selecting ? 'checkbox' : 'button'}
      accessibilityState={selecting ? { checked: !!marked, disabled: !canEdit } : { disabled: closed }}
      accessibilityLabel={selecting ? item.displayName || item.name : undefined}
      testID={selecting ? undefined : mediaKind ? `library.media.${item.name}` : folder || 'parentPath' in item ? `library.folder.${item.name}` : undefined}
      disabled={selecting ? !canEdit : closed}
      style={styles.fileName} delayLongPress={contextLongPressDelay}
      accessibilityActions={!selecting ? [{ name: 'menu', label: text.itemActions }] : undefined}
      onAccessibilityAction={({ nativeEvent }) => { if (nativeEvent.actionName === 'menu') openContextMenu(entryRef.current); }}
      onPressIn={selecting ? () => {
        const token = ++selectionSequence.current;
        selectionTap.current = { start: performance.now(), expected: !marked, token };
        traceLibraryEvent('pressIn', { index: previewIndex, token, selected: !!marked, active: true });
      } : onPressIn} onPressMove={selecting ? undefined : onPressMove}
      onPressOut={selecting ? undefined : onPressOut} onLongPress={selecting ? undefined : onContextLongPress}
      onPress={() => {
        if (selecting) {
          traceLibraryEvent('itemPress', { index: previewIndex, token: selectionTap.current?.token, selected: !!marked, active: true });
          executeAction('select');
          return;
        }
        runPressAction(() => {
          if (ctx.reveal && !folder && parent.length > path.length) ctx.reveal(parent, item.name);
          else if (mediaKind) playMedia();
          else if (folder || 'parentPath' in item) void load(folder ? [...parent, item.name] : parent);
          else return;
          // Opening something from the search results ends the search.
          ctx.closeSearch();
        });
      }}>
      {animatedPreview}
      {label}
    </Pressable>
  );
  const motion = useCellMotion({ reflow: ctx.reflow, id: address, index: previewIndex, columns: currentColumns,
    fading: isLeaving(ctx.fading, [...parent, item.name]), reduceMotion });
  return (
    <Animated.View collapsable={false} onLayout={motion.onLayout} testID={ctx.highlighted ? 'library.highlight' : undefined} onTouchStart={selecting ? () => {
      traceLibraryEvent('pressIn', { index: previewIndex, selected: !!marked, active: true, ready: canEdit });
    } : undefined} style={[{ width: (width - 8) / currentColumns, position: 'relative' as const }, styles.gridCell, pulse,
      // With reduced motion the pulse is a fade, and nothing shrinks or slides.
      !reduceMotion && { opacity: motion.opacity, transform: [...motion.transform, ...(pulse.transform ?? [])] }]}>
      <View collapsable={false} style={styles.fileName}>{entry}</View>
    </Animated.View>
  );
}
