import { useLayoutEffect, useRef } from 'react';
import { traceLibraryEvent } from './libraryInteractionTrace';
import type { useTheme } from 'expo-router/react-navigation';
import { SymbolView } from 'expo-symbols';
import { Animated, Pressable, Text, View, type HostInstance } from 'react-native';

import { useLibraryContextMenu } from './useLibraryContextMenu';
import { useAttentionPulse } from './useAttentionPulse';
import { useCellMotion } from './useCellMotion';
import { isLeaving } from './hideEntries';
import type { Reflow } from './reflow';
import { createLibraryEntryActions, type LibraryEntryActionsContext, type LibraryEntryItem } from './libraryEntryActions';
import { LibraryPreviewView, previewContents, useLibraryPreview } from './LibraryPreview';
import { contextLongPressDelay, gridPreviewRadius, listPreviewRadius } from './contextMenuLayout';
import type { useLabels } from './labels';
import { libraryStyles as styles } from './libraryStyles';
import type { PendingLibraryPresses } from './pendingLibraryPress';
import type { ZipSelection } from './zipSelection';

const aspectRatios = { 1: undefined, 2: 1, 3: 1, 4: 1 };
type Entry = LibraryEntryItem;
export type LibraryEntryPresentationContext = {
  expand: boolean;
  selected: readonly ZipSelection[] | null;
  selectedPaths: ReadonlySet<string>;
  loading: boolean;
  currentColumns: 1 | 2 | 3 | 4;
  colors: ReturnType<typeof useTheme>['colors'];
  dark: boolean;
  reduceMotion: boolean;
  reflow: Reflow;
  /** Entries shrinking away before they leave the list. */
  fading: ReadonlySet<string> | null;
  width: number;
  windowHeight: number;
  listViewportRef: { current: HostInstance | null };
  listGeometryRevision: { current: number };
  previewIndex: number;
  previewVisible: boolean;
  previewActive: boolean;
  setPreviewLayer: (index: number, active: boolean) => void;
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
    width, windowHeight, listViewportRef, listGeometryRevision, previewIndex, previewVisible, previewActive,
    setPreviewLayer, setContextMenuOpen, pendingPresses, text, load, thumbnailDisplayed, measurementVersion } = ctx;
  const { canEdit, actions, executeAction, beginMove, playMedia } = createLibraryEntryActions(item, ctx);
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
      style={[styles.itemLabel, currentColumns !== 1 && styles.gridItemLabel, { color: colors.text }]}>
      {prefix.length > 0 && <Text style={{ color: dark ? '#A3A3A3' : '#737373' }}>{prefix.join('/') + '/'}</Text>}
      {item.displayName || item.name}
    </Text>
  );
  const row = [styles.row, { borderBottomColor: colors.border }];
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

  const { expanded, contentsFade, entryRef, previewValues, onContextLongPress, onPressIn, onPressMove, onPressOut, runPressAction, openContextMenu } = useLibraryContextMenu({
    loading, selected: !!selected, listingStatus: listing.status,
    width, windowHeight, reduceMotion, listViewportRef, listGeometryRevision, previewIndex,
    setPreviewLayer, setContextMenuOpen, pendingPresses, actions, executeAction, dark, colors, cancelLabel: text.cancel,
    previewRadius: currentColumns === 1 ? listPreviewRadius : gridPreviewRadius,
  });
  const preview = previewEnabled ? (
    <LibraryPreviewView item={item} data={displayedPreview}
      onDisplayed={previewVisible ? thumbnailDisplayed : undefined} displayVersion={measurementVersion}
      ratio={aspectRatios[currentColumns]} grid={currentColumns !== 1} photoLabel={text.photo} videoLabel={text.video}
      selected={!!selected && !!marked} reduceMotion={reduceMotion} traceIndex={previewIndex}
      lift={previewValues.progress} contentsOpacity={contentsFade} contents={expanded && listing.status === 'complete' ? previewContents(listing.rootId, address, item) : undefined} />
  ) : null;
  const animatedPreview = preview && (
    <View ref={entryRef} collapsable={false} style={[
      currentColumns !== 1 && { width: '100%' }, previewActive && styles.previewLayer,
    ]}>
      {/* Keep the displayed image mounted and animate it through the shade's opening. */}
      <Animated.View style={{ transform: [
        { translateX: previewValues.x }, { translateY: previewValues.y }, { scale: previewValues.scale },
      ] }}>{preview}</Animated.View>
    </View>
  );
  const content = currentColumns === 1
    ? <View style={[styles.fileRow, styles.caption]}>{animatedPreview}{label}</View>
    : <>{animatedPreview}{label}</>;
  const selecting = !!selected;
  // A full-width row has less room to grow than a card.
  const pulse = useAttentionPulse(!!ctx.highlighted, reduceMotion, currentColumns === 1 ? 1.04 : 1.12);
  const entry = (
    <Pressable accessibilityRole={selecting ? 'checkbox' : 'button'}
      accessibilityState={selecting ? { checked: !!marked, disabled: !canEdit } : { disabled: loading }}
      accessibilityLabel={selecting ? item.displayName || item.name : undefined}
      testID={selecting ? undefined : mediaKind ? `library.media.${item.name}` : folder || 'parentPath' in item ? `library.folder.${item.name}` : undefined}
      disabled={selecting ? !canEdit : loading}
      style={styles.fileName} delayLongPress={contextLongPressDelay}
      accessibilityActions={currentColumns !== 1 && !selecting ? [{ name: 'menu', label: text.itemActions }] : undefined}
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
      {content}
    </Pressable>
  );
  const motion = useCellMotion({ reflow: ctx.reflow, id: address, index: previewIndex, columns: currentColumns,
    fading: isLeaving(ctx.fading, [...parent, item.name]), reduceMotion });
  return (
    <Animated.View collapsable={false} onLayout={motion.onLayout} testID={ctx.highlighted ? 'library.highlight' : undefined} onTouchStart={selecting ? () => {
      traceLibraryEvent('pressIn', { index: previewIndex, selected: !!marked, active: true, ready: canEdit });
    } : undefined} style={[currentColumns === 1 ? [row, styles.fileRow] : {
      width: (width - 8) / currentColumns, position: 'relative' as const,
    }, currentColumns !== 1 && styles.gridCell, previewActive && styles.previewLayer, pulse,
      // With reduced motion the pulse is a fade, and nothing shrinks or slides.
      !reduceMotion && { opacity: motion.opacity, transform: [...motion.transform, ...(pulse.transform ?? [])] }]}>
      <View collapsable={false} style={[styles.fileName, previewActive && styles.previewLayer]}>{entry}</View>
      {/* A card has no button of its own; a long press opens its menu. */}
      {currentColumns === 1 && <View pointerEvents={selected ? 'none' : 'auto'}
        accessibilityElementsHidden={!!selected} importantForAccessibility={selected ? 'no-hide-descendants' : 'auto'}
        style={[styles.fileRow, selected && { opacity: 0 }]}>
          {canEdit && <><Pressable accessibilityRole="button" testID={`library.rename.${item.name}`} disabled={loading}
            onPress={() => executeAction('rename')} style={styles.rowAction}>
            <Text style={{ color: colors.text }}>{text.rename}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" testID={`library.move.${item.name}`} disabled={loading}
            onPress={beginMove} style={styles.rowAction}>
            <Text style={{ color: colors.text }}>{text.move}</Text>
          </Pressable></>}
          <Pressable accessibilityLabel={text.itemActions} testID={`library.actions.${item.name}`} disabled={loading}
            onPress={() => openContextMenu(entryRef.current)} style={styles.rowAction}>
            <SymbolView name="ellipsis" size={20} tintColor={colors.text} />
          </Pressable>
      </View>}
    </Animated.View>
  );
}
