import { useTheme } from 'expo-router/react-navigation';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import type { PropsWithChildren } from 'react';
import { Pressable, StyleSheet, Text, View, type AccessibilityRole, type ColorValue, type ViewStyle } from 'react-native';

type ActionProps = {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  color?: ColorValue;
  testID?: string;
  accessibilityLabel?: string;
  primary?: boolean;
};

export function ActionButton({ title, onPress, disabled, color, testID, accessibilityLabel, primary }: ActionProps) {
  const { colors } = useTheme();
  const foreground = color ?? colors.primary;
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? title}
    accessibilityState={{ disabled: !!disabled }} disabled={disabled} testID={testID} onPress={onPress}
    style={({ pressed }) => [styles.action, { backgroundColor: primary ? foreground : colors.card,
      borderColor: primary ? foreground : colors.border, opacity: disabled ? 0.45 : pressed ? 0.7 : 1 }]}>
    <Text style={[styles.actionText, { color: primary ? '#FFFFFF' : foreground }]}>{title}</Text>
  </Pressable>;
}

export function IconButton({ symbol, label, onPress, testID, selected, disabled, style, role = 'button' }: {
  symbol: SFSymbol; label: string; onPress: () => void; testID?: string; selected?: boolean;
  disabled?: boolean; style?: ViewStyle; role?: AccessibilityRole;
}) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole={role} accessibilityLabel={label}
    accessibilityState={{ selected: !!selected, disabled: !!disabled }} disabled={disabled}
    testID={testID} onPress={onPress}
    style={({ pressed }) => [styles.icon, { backgroundColor: colors.card, borderColor: selected ? colors.primary : colors.border,
      opacity: disabled ? 0.45 : pressed ? 0.65 : 1 }, style]}>
    <SymbolView name={symbol} size={21} tintColor={selected ? colors.primary : colors.text} />
  </Pressable>;
}

export function SettingsGroup({ children }: PropsWithChildren) {
  const { colors } = useTheme();
  return <View style={[styles.group, { backgroundColor: colors.card }]}>{children}</View>;
}

export function SettingsRow({ symbol, title, detail, onPress, testID }: {
  symbol: SFSymbol; title: string; detail?: string; onPress: () => void; testID?: string;
}) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={title} testID={testID} onPress={onPress}
    style={({ pressed }) => [styles.setting, { borderBottomColor: colors.border, opacity: pressed ? 0.65 : 1 }]}>
    <SymbolView name={symbol} size={21} tintColor={colors.text} />
    <Text style={[styles.settingTitle, { color: colors.text }]}>{title}</Text>
    {detail && <Text numberOfLines={1} style={{ color: colors.text }}>{detail}</Text>}
    <SymbolView name="chevron.right" size={13} tintColor={colors.text} />
  </Pressable>;
}

export const ui = StyleSheet.create({
  page: { flex: 1, padding: 16, gap: 12 },
  title: { fontSize: 30, fontWeight: '700', letterSpacing: -0.7 },
  section: { fontSize: 20, fontWeight: '600' },
  muted: { fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  surface: { borderRadius: 14, padding: 12 },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth },
});
const styles = StyleSheet.create({
  action: { minHeight: 44, justifyContent: 'center', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  actionText: { fontSize: 15, fontWeight: '600', textAlign: 'center' },
  icon: { minWidth: 44, minHeight: 44, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center', justifyContent: 'center' },
  group: { borderRadius: 14, overflow: 'hidden' },
  setting: { minHeight: 48, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth },
  settingTitle: { flex: 1, fontSize: 16 },
});
