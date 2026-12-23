import { Animated, Image, Pressable, StyleSheet } from 'react-native';

import type { ContextRect } from './contextMenuLayout';
import type { ContextPreviewAnimation } from './contextPreviewAnimation';

const cornerShade = require('../assets/context-preview-corner-shade.png');
const corners = [
  { right: false, bottom: false, rotation: '0deg' },
  { right: true, bottom: false, rotation: '90deg' },
  { right: true, bottom: true, rotation: '180deg' },
  { right: false, bottom: true, rotation: '270deg' },
] as const;

// Shade around the lifted picture. The picture is mounted when the finger lands, so
// the menu and the dimming can appear together without waiting for an image.
export function ContextMenuShade({ target, frame, values, cornerRadius, onDismiss, dismissLabel }: {
  target: ContextRect; frame: ContextRect; cornerRadius: number; values: ContextPreviewAnimation; onDismiss: () => void; dismissLabel: string;
}) {
  const left = target.x - frame.x;
  const top = target.y - frame.y;
  const scaleOffset = Animated.subtract(values.scale, 1);
  const extraX = Animated.multiply(scaleOffset, target.width / 2);
  const extraY = Animated.multiply(scaleOffset, target.height / 2);
  const leftOffset = Animated.subtract(values.x, extraX);
  const rightOffset = Animated.add(values.x, extraX);
  const topOffset = Animated.subtract(values.y, extraY);
  const bottomOffset = Animated.add(values.y, extraY);
  // The small masks shade the area outside the preview's rounded corners.
  const radius = Math.min(cornerRadius, target.width / 2, target.height / 2);

  return (
    <Pressable accessibilityLabel={dismissLabel} onPress={onDismiss} style={StyleSheet.absoluteFill}>
      <Animated.View pointerEvents="none" style={[styles.shade, { opacity: Animated.multiply(values.progress, 0.42) }, {
        left: 0, top: 0, width: frame.width, height: frame.height,
        transform: [{ translateY: Animated.add(top - frame.height, topOffset) }],
      }]} />
      <Animated.View pointerEvents="none" style={[styles.shade, { opacity: Animated.multiply(values.progress, 0.42) }, {
        left: 0, top: 0, width: frame.width, height: frame.height,
        transform: [{ translateY: Animated.add(top + target.height, bottomOffset) }],
      }]} />
      <Animated.View pointerEvents="none" style={[styles.shade, { opacity: Animated.multiply(values.progress, 0.42) }, {
        left: left - frame.width, top, width: frame.width, height: target.height,
        transform: [{ translateX: leftOffset }, { translateY: values.y }, { scaleY: values.scale }],
      }]} />
      <Animated.View pointerEvents="none" style={[styles.shade, { opacity: Animated.multiply(values.progress, 0.42) }, {
        left: left + target.width, top, width: frame.width, height: target.height,
        transform: [{ translateX: rightOffset }, { translateY: values.y }, { scaleY: values.scale }],
      }]} />
      {corners.map(({ right, bottom, rotation }) => <Animated.View key={rotation} pointerEvents="none" style={{
        position: 'absolute', left: left + (right ? target.width - radius : 0),
        top: top + (bottom ? target.height - radius : 0), width: radius, height: radius, opacity: values.progress,
        transform: [
          { translateX: Animated.add(values.x, Animated.multiply(scaleOffset, (right ? 1 : -1) * (target.width - radius) / 2)) },
          { translateY: Animated.add(values.y, Animated.multiply(scaleOffset, (bottom ? 1 : -1) * (target.height - radius) / 2)) },
          { scale: values.scale },
        ],
      }}><Image accessible={false} source={cornerShade} fadeDuration={0} resizeMode="stretch"
        style={{ width: radius, height: radius, transform: [{ rotate: rotation }] }} /></Animated.View>)}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  shade: { position: 'absolute', backgroundColor: '#000' },
});
