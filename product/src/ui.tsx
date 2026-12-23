import { useTheme } from 'expo-router/react-navigation';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import type { PropsWithChildren } from 'react';
import { Pressable, StyleSheet, Text, View, type AccessibilityRole, type ColorValue, type ViewStyle, Image, type ImageSourcePropType, Switch } from 'react-native';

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

export function IconButton({ symbol, label, onPress, testID, selected, disabled, style, tint, role = 'button' }: {
  symbol: SFSymbol; label: string; onPress: () => void; testID?: string; selected?: boolean;
  disabled?: boolean; style?: ViewStyle; tint?: string; role?: AccessibilityRole;
}) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole={role} accessibilityLabel={label}
    accessibilityState={{ selected: !!selected, disabled: !!disabled }} disabled={disabled}
    testID={testID} onPress={onPress}
    style={({ pressed }) => [styles.icon, { opacity: disabled ? 0.45 : pressed ? 0.65 : 1 }, style]}>
    <SymbolView name={symbol} size={21} tintColor={tint ?? (selected ? colors.primary : colors.text)} />
  </Pressable>;
}

export function SettingsGroup({ children }: PropsWithChildren) {
  const { colors } = useTheme();
  return <View style={[styles.group, { backgroundColor: colors.card }]}>{children}</View>;
}

/** `image` is a tintable outline used where no system symbol fits. */
export function SettingsRow({ symbol, image, title, detail, onPress, testID }: {
  symbol?: SFSymbol; image?: ImageSourcePropType; title: string; detail?: string; onPress: () => void; testID?: string;
}) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={title} testID={testID} onPress={onPress}
    accessibilityValue={detail ? { text: detail } : undefined}
    style={({ pressed }) => [styles.setting, { borderBottomColor: colors.border, opacity: pressed ? 0.65 : 1 }]}>
    {image ? <Image source={image} style={{ width: 22, height: 22, tintColor: colors.text }} />
      : symbol && <SymbolView name={symbol} size={21} tintColor={colors.text} />}
    <Text numberOfLines={1} style={[styles.settingTitle, { color: colors.text }]}>{title}</Text>
    {detail && <Text numberOfLines={1} style={{ color: colors.text }}>{detail}</Text>}
    <SymbolView name="chevron.right" size={13} tintColor={colors.text} />
  </Pressable>;
}

/** A setting that is on or off, shown inside a SettingsGroup. */
export function SwitchRow({ title, value, disabled, onChange }: {
  title: string; value: boolean; disabled?: boolean; onChange: (value: boolean) => void;
}) {
  const { colors } = useTheme();
  return <View style={styles.switchRow}>
    <Text style={{ color: colors.text, flexShrink: 1 }}>{title}</Text>
    {/* React Native pins a switch to the top of a row unless told otherwise. */}
    <Switch style={styles.switch} accessibilityLabel={title} value={value} disabled={disabled} onValueChange={onChange} />
  </View>;
}

/** The line under a screen's title row. It is laid over the row, so it moves nothing, and reaches
 * both edges through the 16pt the screens keep at their sides. */
export function HeaderLine() {
  const { colors } = useTheme();
  return <View pointerEvents="none" style={[styles.headerLine, { backgroundColor: colors.border }]} />;
}

export const ui = StyleSheet.create({
  page: { flex: 1, padding: 16, gap: 12 },
  heading: { fontSize: 16, fontWeight: '600' },
  // A screen's title row, held above whatever scrolls under it.
  screenTop: { paddingHorizontal: 16, paddingTop: 8 },
  screenTitle: { minHeight: 44, justifyContent: 'center' },
  muted: { fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  surface: { borderRadius: 14, padding: 12 },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth },
});
const styles = StyleSheet.create({
  headerLine: { position: 'absolute', left: -16, right: -16, bottom: 0, height: 1 },
  action: { minHeight: 44, justifyContent: 'center', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  actionText: { fontSize: 15, fontWeight: '600', textAlign: 'center' },
  icon: { minWidth: 44, minHeight: 44,
    alignItems: 'center', justifyContent: 'center' },
  group: { borderRadius: 14, overflow: 'hidden' },
  switchRow: { minHeight: 48, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  switch: { alignSelf: 'center' },
  setting: { minHeight: 48, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth },
  settingTitle: { flex: 1, fontSize: 16 },
});
