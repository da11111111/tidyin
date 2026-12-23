import { SymbolView, type SFSymbol } from 'expo-symbols';
import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, Text, useWindowDimensions, View, type ColorValue, type HostInstance } from 'react-native';

import { ContextMenuShade } from './ContextMenuShade';
import { contextMenuLayout, type ContextPreviewPlacement, type ContextRect } from './contextMenuLayout';
import type { ContextPreviewAnimation } from './contextPreviewAnimation';
import { libraryStyles as styles } from './libraryStyles';

export type ContextOverlayAction = { id: string; title: string; symbol: SFSymbol; destructive?: boolean; disabled?: boolean };
type Overlay = {
  id: string; target: ContextRect; radius: number; placement: ContextPreviewPlacement; values: ContextPreviewAnimation;
  interactive: boolean; actions: ContextOverlayAction[]; dismissLabel: string;
  background: ColorValue; border: ColorValue; text: ColorValue;
  onReady: () => void; onCancel: () => void; onAction: (id: string) => void;
};
type OverlayController = {
  present: (overlay: Overlay) => void;
  update: (id: string, patch: Partial<Pick<Overlay, 'interactive' | 'actions' | 'onAction'>>) => void;
  dismiss: (id: string) => void;
  cancel: () => void;
  setPicture: (id: string, picture: ReactNode) => void;
};
const OverlayContext = createContext<OverlayController | null>(null);

export function useLibraryContextOverlay() {
  const controller = useContext(OverlayContext);
  if (!controller) throw new Error('Library context overlay provider is missing');
  return controller;
}

/** Hands the item's picture to the window above the screen, which draws and moves it. */
export function useLiftedPicture(id: string, picture: ReactNode) {
  const overlay = useLibraryContextOverlay();
  useLayoutEffect(() => { overlay.setPicture(id, picture); });
}

// One window-level host stays in the same React tree throughout a gesture.
// It never takes touch ownership until the long press has been recognized.
export function LibraryContextOverlayProvider({ children }: { children: ReactNode }) {
  const root = useRef<HostInstance>(null);
  const current = useRef<Overlay | null>(null);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [picture, setPicture] = useState<{ id: string; node: ReactNode } | null>(null);
  const [measuredFrame, setMeasuredFrame] = useState<{ rect: ContextRect; windowWidth: number; windowHeight: number } | null>(null);
  const { width, height } = useWindowDimensions();
  const controller = useMemo<OverlayController>(() => ({
    present(next) {
      if (current.current && current.current.id !== next.id) current.current.onCancel();
      current.current = next;
      setOverlay(next);
    },
    update(id, patch) {
      if (current.current?.id !== id) return;
      current.current = { ...current.current, ...patch };
      setOverlay(current.current);
    },
    dismiss(id) {
      if (current.current?.id !== id) return;
      current.current = null;
      setOverlay(null);
      setPicture(null);
    },
    setPicture(id, node) {
      setPicture((previous) => node ? { id, node } : previous?.id === id ? null : previous);
    },
    cancel() { current.current?.onCancel(); },
  }), []);
  const measureFrame = () => root.current?.measureInWindow((x, y, w, h) => {
    if (w > 0 && h > 0) setMeasuredFrame((previous) => previous && previous.rect.x === x && previous.rect.y === y &&
      previous.rect.width === w && previous.rect.height === h && previous.windowWidth === width && previous.windowHeight === height
      ? previous : { rect: { x, y, width: w, height: h }, windowWidth: width, windowHeight: height });
  });
  const frameReady = !!measuredFrame && measuredFrame.windowWidth === width && measuredFrame.windowHeight === height;
  const frame = frameReady ? measuredFrame.rect : { x: 0, y: 0, width, height };
  return <OverlayContext.Provider value={controller}>
    <View ref={root} collapsable={false} style={overlayStyles.root} onLayout={measureFrame}>
      <View style={overlayStyles.root} accessibilityElementsHidden={!!overlay?.interactive && frameReady}
        importantForAccessibility={overlay?.interactive && frameReady ? 'no-hide-descendants' : 'auto'}>{children}</View>
      {overlay && <OverlayLayer key={overlay.id} overlay={overlay} frame={frame} frameReady={frameReady}
        picture={picture?.id === overlay.id ? picture.node : null} />}
    </View>
  </OverlayContext.Provider>;
}

function OverlayLayer({ overlay, frame, frameReady, picture }: {
  overlay: Overlay; frame: ContextRect; frameReady: boolean; picture: ReactNode;
}) {
  const ready = useRef(false);
  useLayoutEffect(() => {
    if (frameReady && !ready.current) { ready.current = true; overlay.onReady(); }
  }, [overlay, frameReady]);
  const layout = contextMenuLayout(overlay.target, frame, overlay.actions.length, overlay.placement);
  const interactive = overlay.interactive && frameReady;
  // Mount and lay out the menu before recognition. Reveal it during the final
  // 5% of the preview animation, while input remains gated until recognition.
  const menuOpacity = overlay.values.progress.interpolate({
    inputRange: [0, 0.95, 1], outputRange: [0, 0, 1], extrapolate: 'clamp',
  });
  return <View style={overlayStyles.layer} pointerEvents={interactive ? 'box-none' : 'none'}
    accessibilityViewIsModal={interactive} accessibilityElementsHidden={!interactive}>
    <ContextMenuShade target={overlay.target} frame={frame} values={overlay.values} cornerRadius={overlay.radius}
      onDismiss={overlay.onCancel} dismissLabel={overlay.dismissLabel} />
    <LiftedPicture overlay={overlay} frame={frame}>{picture}</LiftedPicture>
    {frameReady && <Animated.ScrollView pointerEvents={interactive ? 'auto' : 'none'}
      accessibilityElementsHidden={!interactive} importantForAccessibility={interactive ? 'auto' : 'no-hide-descendants'}
      style={[styles.contextMenu, { ...layout.menu, opacity: menuOpacity,
        backgroundColor: overlay.background, borderColor: overlay.border }]}>
      {overlay.actions.map((action) => <TextAction key={action.id} action={action} color={overlay.text} onPress={() => overlay.onAction(action.id)} />)}
    </Animated.ScrollView>}
  </View>;
}

// The picture, the shade's opening and the menu are all moved from here, by one set of values.
function LiftedPicture({ overlay: { values, target }, frame, children }: { overlay: Overlay; frame: ContextRect; children: ReactNode }) {
  // Unseen until the lift starts: until then the item itself is what shows.
  const opacity = useMemo(() => values.progress.interpolate({
    inputRange: [0, 0.001], outputRange: [0, 1], extrapolate: 'clamp',
  }), [values]);
  return <Animated.View pointerEvents="none" style={{
    position: 'absolute', left: target.x - frame.x, top: target.y - frame.y, width: target.width, height: target.height,
    opacity, transform: [{ translateX: values.x }, { translateY: values.y }, { scale: values.scale }],
  }}>{children}</Animated.View>;
}

function TextAction({ action, color, onPress }: { action: ContextOverlayAction; color: ColorValue; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={action.title} testID={`library.context.action.${action.id}`}
    accessibilityState={{ disabled: !!action.disabled }} disabled={action.disabled}
    onPress={onPress} style={[styles.contextAction, action.disabled && { opacity: 0.45 }]}>
    <SymbolView name={action.symbol} size={19} tintColor={action.destructive ? '#FF453A' : color} />
    <Text numberOfLines={2} adjustsFontSizeToFit style={{ flex: 1, color: action.destructive ? '#FF453A' : color, fontSize: 16 }}>{action.title}</Text>
  </Pressable>;
}

const overlayStyles = StyleSheet.create({
  root: { flex: 1 },
  layer: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 1000, elevation: 1000 },
});
