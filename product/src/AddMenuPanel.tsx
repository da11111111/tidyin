import { SymbolView, type SFSymbol } from 'expo-symbols';
import { useTheme } from 'expo-router/react-navigation';
import { useEffect, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';

export type AddAction = { symbol: SFSymbol; label: string; onPress: () => void };

/** Large add buttons that grow out of the header's add button. It stays mounted
 * until the closing animation ends, and is a plain overlay so that a system
 * picker can be presented right after it closes. */
export function AddMenuPanel({ open, top, actions, emptyText, closeLabel, onClose }: {
  open: boolean; top: number; actions: readonly AddAction[]; emptyText: string; closeLabel: string; onClose: () => void;
}) {
  const { colors } = useTheme();
  const [progress] = useState(() => new Animated.Value(0));
  const [closed, setClosed] = useState(true);
  if (open && closed) setClosed(false);

  useEffect(() => {
    const animation = open
      ? Animated.spring(progress, { toValue: 1, speed: 22, bounciness: 7, useNativeDriver: true })
      : Animated.timing(progress, { toValue: 0, duration: 140, useNativeDriver: true });
    animation.start(({ finished }) => { if (finished && !open) setClosed(true); });
    return () => animation.stop();
  }, [open, progress]);

  if (closed) return null;
  return <View style={[styles.overlay, { top }]} pointerEvents={open ? 'auto' : 'none'} accessibilityViewIsModal>
    <Animated.View style={[StyleSheet.absoluteFill, styles.shade, { opacity: progress }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} style={StyleSheet.absoluteFill} onPress={onClose} />
    </Animated.View>
    <Animated.View style={[styles.anchor, { opacity: progress,
      transform: [{ scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.15, 1] }) }] }]}>
      <View style={[styles.tail, { backgroundColor: colors.card, borderColor: colors.border }]} />
      <View style={[styles.panel, { backgroundColor: colors.card, borderColor: colors.border }]}>
        {actions.map(({ symbol, label, onPress }) => <Pressable key={symbol} accessibilityRole="button"
          accessibilityLabel={label} onPress={onPress}
          style={({ pressed }) => [styles.tile, { backgroundColor: colors.background }, pressed && styles.pressed]}>
          <SymbolView name={symbol} size={30} tintColor={colors.primary} />
          <Text numberOfLines={2} style={[styles.label, { color: colors.text }]}>{label}</Text>
        </Pressable>)}
        {actions.length === 0 && <Text style={[styles.empty, { color: colors.text }]}>{emptyText}</Text>}
      </View>
    </Animated.View>
  </View>;
}

const styles = StyleSheet.create({
  overlay: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 10 },
  shade: { backgroundColor: 'rgba(0,0,0,0.2)' },
  // The panel scales from the tail, just under the add button.
  anchor: { marginHorizontal: 12, marginTop: 8, transformOrigin: 'right top' },
  tail: { position: 'absolute', right: 15, top: -6, width: 12, height: 12, borderLeftWidth: StyleSheet.hairlineWidth,
    borderTopWidth: StyleSheet.hairlineWidth, transform: [{ rotate: '45deg' }], zIndex: 1 },
  panel: { flexDirection: 'row', gap: 8, padding: 10, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } },
  tile: { flex: 1, minHeight: 88, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 6, borderRadius: 12 },
  pressed: { opacity: 0.6 },
  label: { fontSize: 12, textAlign: 'center' },
  empty: { flex: 1, textAlign: 'center', paddingVertical: 24 },
});
