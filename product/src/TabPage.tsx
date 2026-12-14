import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from 'expo-router/react-navigation';

export function TabPage({ title, testID }: { title: string; testID: string }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <Text accessibilityRole="header" testID={testID} style={[styles.title, { color: colors.text }]}>
        {title}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 24 },
  title: { fontSize: 24, fontWeight: '600' },
});
