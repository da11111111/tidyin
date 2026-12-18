import { useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { SymbolView } from 'expo-symbols';
import { Pressable, StyleSheet, Text } from 'react-native';

type Props = {
  destination: '/settings' | '/storage';
  label: string;
  testID: string;
};

export function ScreenBackButton({ destination, label, testID }: Props) {
  const router = useRouter();
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} testID={testID}
    onPress={() => router.navigate(destination)}
    style={({ pressed }) => [styles.button, { opacity: pressed ? 0.65 : 1 }]}>
    <SymbolView name="chevron.left" size={17} tintColor={colors.primary} />
    <Text style={{ color: colors.primary, fontSize: 16 }}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  button: { minHeight: 44, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6 },
});
