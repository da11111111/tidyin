import { useTheme } from 'expo-router/react-navigation';
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { Animated, Easing, PlatformColor, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';

import type { useLabels } from './labels';
import { folderScan } from './optimizeSelectedDirectory';
import type { CardStatus, Failure, TaskAction } from './statusSummary';

const CARD_WIDTH = 90;
const CARD_HEIGHT = 36;

function ProgressRing({ percent }: { percent: number }) {
  const { colors } = useTheme();
  const [turn] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const animation = Animated.loop(Animated.timing(turn, {
      toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: true, isInteraction: false,
    }));
    animation.start();
    return () => animation.stop();
  }, [turn]);
  return <View style={styles.ring}>
    <Animated.View style={[StyleSheet.absoluteFill, styles.arc, { borderColor: colors.border, borderTopColor: colors.primary,
      transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }]} />
    <Text allowFontScaling={false} style={[styles.percent, { color: colors.text }]}>{percent}%</Text>
  </View>;
}

function ActionRow({ action }: { action: TaskAction }) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" onPress={action.onPress}
    style={[styles.button, { borderColor: colors.border }, action.primary && { backgroundColor: colors.primary, borderColor: colors.primary }]}>
    <Text style={[styles.buttonText, { color: action.primary ? '#fff' : colors.text }]}>{action.label}</Text>
  </Pressable>;
}

function FailureList({ items, text }: { items: readonly Failure[]; text: ReturnType<typeof useLabels> }) {
  const { colors } = useTheme();
  const [chosen, setChosen] = useState('');
  const single = items.length === 1;
  return <>
    <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
      {single ? items[0].title : text.failureCount(items.length)}
    </Text>
    <ScrollView style={styles.detail}>
      {items.map((item) => {
        const shown = single || chosen === item.key;
        return <View key={item.key} style={styles.item}>
          {!single && <Pressable accessibilityRole="button" accessibilityState={{ expanded: shown }} style={styles.itemTitle}
            onPress={() => setChosen(shown ? '' : item.key)}>
            <View style={[styles.dot, styles.failedDot]} />
            <Text style={[styles.itemText, { color: colors.text }]}>{item.title}</Text>
          </Pressable>}
          {shown && !!item.detail && <Text selectable style={{ color: colors.text }}>{item.detail}</Text>}
          {shown && item.actions.map((action) => <ActionRow key={action.label} action={action} />)}
        </View>;
      })}
    </ScrollView>
    <ActionRow action={{ label: text.close, onPress: () => items.forEach((item) => item.dismiss()) }} />
  </>;
}

/** The small card beside a screen title, and the same card grown to show its
 * details. Put `card` in the header, spread `header` on the header view and put
 * `panel` last in the screen. */
export function useStatusCard(status: CardStatus | undefined, text: ReturnType<typeof useLabels>, showScan = false) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const scan = useSyncExternalStore(folderScan.subscribe, folderScan.state);
  const scanPercent = useSyncExternalStore(folderScan.subscribe, folderScan.percent);
  const [headerPlace, setHeaderPlace] = useState({ x: 0, y: 0, bottom: 0 });
  const [cardPlace, setCardPlace] = useState({ x: 0, y: 0 });
  const [open, setOpen] = useState(false);
  const [progress] = useState(() => new Animated.Value(0));
  const [closed, setClosed] = useState(true);
  const [contentHeight, setContentHeight] = useState(0);
  // A plain success has nothing to open.
  const opens = !!status && (status.kind !== 'done' || status.actions.length > 0);
  // Kept while the card shrinks, after the status itself is gone.
  const [last, setLast] = useState<CardStatus>();
  if (opens && open && status !== last && JSON.stringify(status) !== JSON.stringify(last)) setLast(status);
  if (open && !opens) setOpen(false);
  if (open && closed) setClosed(false);

  useEffect(() => {
    // Size changes cannot run on the native driver.
    const animation = open && contentHeight
      ? Animated.spring(progress, { toValue: 1, speed: 20, bounciness: 6, useNativeDriver: false })
      : Animated.timing(progress, { toValue: 0, duration: 160, useNativeDriver: false });
    animation.start(({ finished }) => { if (finished && !open) setClosed(true); });
    return () => animation.stop();
  }, [open, contentHeight, progress]);

  const small = status ?? (!showScan ? undefined
    : scan === 'running' ? { kind: 'running' as const, label: text.backgroundOrganizing, percent: scanPercent }
    : scan === 'done' ? { kind: 'done' as const } : undefined);
  // What the small card shows. It is kept while the card folds away, after the status is gone.
  const [kept, setKept] = useState<{ kind: CardStatus['kind']; label: string; percent: number }>();
  const drawn = small ? { kind: small.kind, percent: small.kind === 'running' ? small.percent : 0,
    label: small.kind === 'running' ? small.label : small.kind === 'done' ? text.backgroundOrganized : text.taskFailed } : kept;
  if (small && drawn && (kept?.kind !== drawn.kind || kept.label !== drawn.label || kept.percent !== drawn.percent)) setKept(drawn);

  const present = !!small;
  const [appear] = useState(() => new Animated.Value(0));
  useEffect(() => {
    // A width cannot run on the native driver.
    const animation = Animated.timing(appear, { toValue: present ? 1 : 0, duration: 240,
      easing: Easing.out(Easing.cubic), useNativeDriver: false });
    animation.start(({ finished }) => { if (finished && !present) setKept(undefined); });
    return () => animation.stop();
  }, [present, appear]);
  // The spinner gives way to the result without a jump.
  const [swap] = useState(() => new Animated.Value(1));
  useLayoutEffect(() => {
    swap.setValue(0);
    const animation = Animated.timing(swap, { toValue: 1, duration: 220, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [drawn?.kind, swap]);

  const card = drawn ? <View style={[styles.slot, open && styles.hidden]} onLayout={({ nativeEvent: { layout } }) => {
    if (layout.x !== cardPlace.x || layout.y !== cardPlace.y) setCardPlace({ x: layout.x, y: layout.y });
  }}>
    {/* Opens from the middle and closes back: the card keeps its size and is uncovered. */}
    <Animated.View style={[styles.reveal, { width: appear.interpolate({ inputRange: [0, 1], outputRange: [0, CARD_WIDTH] }),
      height: appear.interpolate({ inputRange: [0, 1], outputRange: [0, CARD_HEIGHT] }) }]}>
      <Pressable testID={drawn.kind === 'failed' ? 'library.notice' : undefined} accessibilityRole={opens ? 'button' : 'text'} disabled={!opens} onPress={() => setOpen(true)}
        accessibilityLabel={drawn.kind === 'running' ? `${drawn.label} ${drawn.percent}%` : drawn.label}
        style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Animated.View style={[styles.content, { opacity: swap }]}>
          {drawn.kind === 'running' ? <ProgressRing percent={drawn.percent} />
            : <View style={[styles.dot, drawn.kind === 'failed' && styles.failedDot]} />}
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.label, { color: colors.text }]}>{drawn.label}</Text>
        </Animated.View>
      </Pressable>
    </Animated.View>
  </View> : null;

  // The live status while open, so progress keeps moving.
  const view = opens && open ? status : last;
  const fullWidth = width - 24;
  const between = (from: number, to: number) => progress.interpolate({ inputRange: [0, 1], outputRange: [from, to] });
  const left = headerPlace.x + cardPlace.x;
  const top = headerPlace.y + cardPlace.y;

  const panel = !closed && view ? <View style={StyleSheet.absoluteFill} pointerEvents={open ? 'auto' : 'none'} accessibilityViewIsModal>
    <Animated.View style={[StyleSheet.absoluteFill, styles.shade, { opacity: progress }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={text.close} style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} />
    </Animated.View>
    <Animated.View style={[styles.panel, { backgroundColor: colors.card, borderColor: colors.border,
      left: between(left, 12), top: between(top, top + CARD_HEIGHT + 6),
      width: between(CARD_WIDTH, fullWidth), height: between(CARD_HEIGHT, contentHeight || CARD_HEIGHT),
      borderRadius: between(10, 20) }]}>
      <Animated.View style={[styles.body, { width: fullWidth, opacity: progress }]}
        onLayout={({ nativeEvent: { layout } }) => setContentHeight(layout.height)}>
        {view.kind === 'failed' ? <FailureList items={view.items} text={text} /> : <>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{view.title}</Text>
          {view.kind === 'running' && <Text style={{ color: colors.text }}>{view.detail}</Text>}
          {view.actions.map((action) => <ActionRow key={action.label} action={action} />)}
        </>}
      </Animated.View>
    </Animated.View>
  </View> : null;

  return {
    card, panel, headerBottom: headerPlace.bottom,
    header: { onLayout: ({ nativeEvent: { layout } }: LayoutChangeEvent) =>
      setHeaderPlace({ x: layout.x, y: layout.y, bottom: layout.y + layout.height }) },
  };
}

const styles = StyleSheet.create({
  slot: { width: CARD_WIDTH, height: CARD_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  hidden: { opacity: 0 },
  reveal: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  card: { width: CARD_WIDTH, height: CARD_HEIGHT, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    paddingHorizontal: 6, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
  content: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  ring: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  arc: { borderRadius: 12, borderWidth: 2 },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: PlatformColor('systemGreen') },
  failedDot: { backgroundColor: PlatformColor('systemRed') },
  percent: { fontSize: 8, fontVariant: ['tabular-nums'] },
  label: { flexShrink: 1, fontSize: 12 },
  shade: { backgroundColor: 'rgba(0, 0, 0, 0.25)' },
  panel: { position: 'absolute', overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  body: { position: 'absolute', left: 0, top: 0, padding: 16, gap: 10 },
  title: { fontSize: 16, fontWeight: '700' },
  detail: { maxHeight: 240 },
  item: { gap: 8, paddingBottom: 6 },
  itemTitle: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 },
  itemText: { flexShrink: 1, fontSize: 15 },
  button: { minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  buttonText: { fontSize: 15 },
});
