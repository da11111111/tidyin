import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { StyleSheet, View } from 'react-native';

/** A list with nothing in it shows only its mark, near the top. The words stay for VoiceOver. */
export function EmptyState({ symbol, label }: { symbol: SymbolViewProps['name']; label: string }) {
  return <View accessible accessibilityLabel={label} style={styles.empty}>
    <SymbolView name={symbol} size={44} tintColor="#aeaeb2" />
  </View>;
}

const styles = StyleSheet.create({
  empty: { paddingTop: 32, alignItems: 'center' },
});
