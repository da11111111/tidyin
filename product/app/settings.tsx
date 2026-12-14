import { useTheme } from 'expo-router/react-navigation';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';

import { useAppearance } from '../src/appearance';
import { themePreferences } from '../src/database';
import { useLabels } from '../src/labels';

export default function Screen() {
  const text = useLabels();
  const { colors } = useTheme();
  const { preference, pending, failed, update } = useAppearance();

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={styles.content}
    >
      <Text accessibilityRole="header" testID="screen.settings" style={[styles.heading, { color: colors.text }]}>
        {text.appearance}
      </Text>
      {themePreferences.map((choice) => {
        const selected = preference === choice;
        return (
          <Pressable
            key={choice}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected, disabled: pending }}
            testID={`theme.option.${choice}${selected ? '.selected' : ''}`}
            disabled={pending}
            onPress={() => { void update(choice); }}
            style={[styles.option, { borderColor: selected ? colors.primary : colors.border }]}
          >
            <Text style={{ color: colors.text }}>{text[choice]}</Text>
            {selected && <Text style={{ color: colors.primary }}>✓</Text>}
          </Pressable>
        );
      })}
      {failed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.saveError}</Text>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 24, gap: 12 },
  heading: { fontSize: 24, fontWeight: '600' },
  option: {
    minHeight: 48, padding: 12, borderWidth: 1, borderRadius: 8,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
});
