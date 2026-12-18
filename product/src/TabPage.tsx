import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from 'expo-router/react-navigation';
import { ui } from './ui';

export function TabPage({ title, testID }: { title: string; testID: string }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <Text accessibilityRole="header" testID={testID} style={[ui.heading, { color: colors.text }]}>
        {title}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 24 },
});
