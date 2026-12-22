import { useTheme } from 'expo-router/react-navigation';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { ui } from './ui';

/** One stop before leaving for a web page: a sentence whose link word opens it. */
export function LinkNoticeModal({ visible, title, before, link, after, closeLabel, onOpen, onClose }: {
  visible: boolean; title: string; before: string; link: string; after: string; closeLabel: string;
  onOpen: () => void; onClose: () => void;
}) {
  const { colors } = useTheme();
  return <Modal transparent visible={visible} animationType="fade" onRequestClose={onClose}>
    <View style={styles.backdrop}>
      <View accessibilityViewIsModal style={[styles.card, { backgroundColor: colors.card }]}>
        <Text accessibilityRole="header" style={[ui.heading, styles.center, { color: colors.text }]}>{title}</Text>
        <Text style={[styles.body, { color: colors.text }]}>
          {before}
          <Text testID="link-notice.open" accessibilityRole="link" onPress={onOpen}
            style={[styles.link, { color: colors.primary }]}>{link}</Text>
          {after}
        </Text>
        <Pressable testID="link-notice.close" accessibilityRole="button" onPress={onClose}
          style={[styles.close, { borderTopColor: colors.border }]}>
          <Text style={[ui.heading, { color: colors.primary }]}>{closeLabel}</Text>
        </Pressable>
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, backgroundColor: 'rgba(0,0,0,0.35)' },
  card: { width: '100%', maxWidth: 320, borderRadius: 14, paddingTop: 18, overflow: 'hidden' },
  center: { textAlign: 'center', paddingHorizontal: 16 },
  body: { textAlign: 'center', paddingHorizontal: 18, paddingTop: 10, paddingBottom: 18, lineHeight: 24 },
  link: { textDecorationLine: 'underline' },
  close: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderTopWidth: StyleSheet.hairlineWidth },
});
