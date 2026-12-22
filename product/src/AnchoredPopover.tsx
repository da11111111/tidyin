import { useState, type PropsWithChildren } from 'react';
import { useTheme } from 'expo-router/react-navigation';
import { SymbolView } from 'expo-symbols';
import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ui } from './ui';

export type PopoverAnchor = { x: number; y: number; width: number; height: number };

export function AnchoredPopover({ anchor, title, dismissLabel, closeTestID, onClose, maxWidth = 340,
  estimatedHeight, children }: PropsWithChildren<{
    anchor: PopoverAnchor; title?: string; dismissLabel: string; closeTestID: string; onClose: () => void;
    maxWidth?: number; estimatedHeight: number;
  }>) {
  const { colors } = useTheme();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [height, setHeight] = useState(estimatedHeight);
  const width = Math.min(maxWidth, screenWidth - 24);
  const left = Math.max(12, screenWidth - width - 12);
  const top = Math.max(insets.top + 8, Math.min(anchor.y + anchor.height + 8, screenHeight - insets.bottom - height - 8));
  return <Modal transparent visible animationType="none" onRequestClose={onClose}>
    <View style={StyleSheet.absoluteFill}>
      <Pressable accessibilityLabel={dismissLabel} onPress={onClose} style={StyleSheet.absoluteFill} />
      <View accessibilityViewIsModal onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
        style={[styles.card, { width, left, top, maxHeight: screenHeight - insets.top - insets.bottom - 16,
          backgroundColor: colors.card, borderColor: colors.border }]}>
        <ScrollView bounces={false}>
          {title && <View style={styles.header}>
            <Text accessibilityRole="header" style={[ui.heading, { color: colors.text }]}>{title}</Text>
            <Pressable testID={closeTestID} accessibilityRole="button" accessibilityLabel={dismissLabel} onPress={onClose} style={styles.close}>
              <SymbolView name="xmark" size={16} tintColor={colors.text} />
            </Pressable>
          </View>}
          {children}
        </ScrollView>
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  card: { position: 'absolute', borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, padding: 12,
    shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  close: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
});
