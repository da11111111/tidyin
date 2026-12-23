import { useState, type PropsWithChildren } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

const actionWidth = 80;

/** A row that shows a delete button when swiped left. It scrolls sideways rather than using a
 * gesture library, so it also works in the app already installed. */
export function SwipeToDelete({ label, onDelete, children }: PropsWithChildren<{ label: string; onDelete: () => void }>) {
  const [width, setWidth] = useState(0);
  return <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
    <ScrollView horizontal bounces={false} showsHorizontalScrollIndicator={false}
      snapToOffsets={[0, actionWidth]} decelerationRate="fast" directionalLockEnabled>
      <View style={{ width: width || undefined }}>{children}</View>
      <Pressable accessibilityRole="button" accessibilityLabel={label} testID="folders.recent.delete"
        onPress={onDelete} style={styles.action}>
        <Text style={styles.label}>{label}</Text>
      </Pressable>
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  action: { width: actionWidth, backgroundColor: '#d70015', alignItems: 'center', justifyContent: 'center' },
  label: { color: '#FFFFFF', fontWeight: '600' },
});
