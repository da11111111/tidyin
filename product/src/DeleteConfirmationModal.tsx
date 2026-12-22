import { Modal, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useTheme } from 'expo-router/react-navigation';

export function DeleteConfirmationModal({
  visible, permanent, locked, ready, saving, title, trashExplanation, permanentExplanation,
  cancelTitle, trashTitle, permanentTitle, onToggle, onCancel, onConfirm,
}: {
  visible: boolean;
  permanent: boolean;
  locked: boolean;
  ready: boolean;
  saving: boolean;
  title: string;
  trashExplanation: string;
  permanentExplanation: string;
  cancelTitle: string;
  trashTitle: string;
  permanentTitle: string;
  onToggle: (value: boolean) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { colors, dark } = useTheme();
  const foreground = permanent ? '#FF453A' : colors.primary;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View accessibilityViewIsModal style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
          <Text style={[styles.description, { color: colors.text }]}>
            {permanent ? permanentExplanation : trashExplanation}
          </Text>
          <View style={[styles.toggleRow, { borderColor: colors.border }]}>
            <Text style={[styles.toggleLabel, { color: colors.text }]}>{permanentTitle}</Text>
            <View style={styles.toggleSlot}>
              <Switch
                accessibilityLabel={permanentTitle}
                accessibilityRole="switch"
                testID="delete.permanent-toggle"
                value={permanent}
                disabled={locked || !ready || saving}
                onValueChange={onToggle}
                trackColor={{ false: dark ? '#48484A' : '#D1D1D6', true: '#FF453A' }}
              />
            </View>
          </View>
          <View style={styles.buttons}>
            <Pressable accessibilityRole="button" testID="delete.cancel" onPress={onCancel}
              style={({ pressed }) => [styles.button, styles.cancel, { borderColor: colors.border, opacity: pressed ? 0.65 : 1 }]}>
              <Text style={[styles.buttonText, { color: colors.text }]}>{cancelTitle}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" testID="delete.confirm" disabled={!ready || saving} onPress={onConfirm}
              style={({ pressed }) => [styles.button, { backgroundColor: foreground, opacity: !ready || saving ? 0.45 : pressed ? 0.7 : 1 }]}>
              <Text style={[styles.buttonText, styles.confirmText]}>{permanent ? permanentTitle : trashTitle}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#0009', justifyContent: 'center', alignItems: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 420, borderWidth: StyleSheet.hairlineWidth, borderRadius: 20, padding: 20, gap: 16 },
  title: { fontSize: 20, lineHeight: 26, fontWeight: '600', textAlign: 'center' },
  description: { fontSize: 15, lineHeight: 21, textAlign: 'center' },
  toggleRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14,
    borderWidth: StyleSheet.hairlineWidth, borderRadius: 12 },
  toggleLabel: { flex: 1, fontSize: 16, lineHeight: 22 },
  // The iOS switch can be wider than the size it reports; give it room of its own.
  toggleSlot: { width: 68, alignItems: 'center', justifyContent: 'center' },
  buttons: { flexDirection: 'row', gap: 10 },
  button: { flex: 1, minHeight: 48, borderRadius: 12, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 10 },
  cancel: { borderWidth: StyleSheet.hairlineWidth },
  buttonText: { fontSize: 16, lineHeight: 20, fontWeight: '600', textAlign: 'center' },
  confirmText: { color: '#FFFFFF' },
});
