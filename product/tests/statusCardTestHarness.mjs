// React and the native animation clock are the only replaced boundaries. The real TSX hook runs.
import { readFileSync, existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const modules = {
  react: `export const useState = (initial) => globalThis.cardHooks.state(initial);
    export const useRef = (initial) => globalThis.cardHooks.ref(initial);
    export const useEffect = (start, deps) => globalThis.cardHooks.effect(start, deps);
    export const useLayoutEffect = useEffect;
    export const useSyncExternalStore = (_subscribe, snapshot) => snapshot();`,
  'react/jsx-runtime': `export const jsx = (type, props) => ({ type, props }); export const jsxs = jsx; export const Fragment = 'Fragment';`,
  'expo-router/react-navigation': `export const useTheme = () => ({ colors: { card: 'card', border: 'border', text: 'text', primary: 'primary' } });`,
  './optimizeSelectedDirectory': `export const folderScan = { subscribe() {}, state: () => globalThis.cardScan.kind, percent: () => globalThis.cardScan.percent };`,
  'react-native': `export const Animated = globalThis.cardNative.Animated; export const Easing = globalThis.cardNative.Easing;
    export const PlatformColor = (name) => name;
    export const View = 'View', Text = 'Text', Pressable = 'Pressable', ScrollView = 'ScrollView';
    export const StyleSheet = { create: (styles) => styles, hairlineWidth: 0.5, absoluteFill: { position: 'absolute' } };
    export const useWindowDimensions = () => ({ width: 390, height: 844 });`,
};

export const number = (value) => typeof value === 'number' ? value : value?.get?.();
const node = (get) => ({ get, interpolate: (config) => interpolate(get, config) });
function interpolate(get, { inputRange, outputRange, easing = (t) => t, extrapolate }) {
  return node(() => {
    let value = get();
    if (extrapolate === 'clamp') value = Math.max(inputRange[0], Math.min(inputRange.at(-1), value));
    let at = inputRange.findIndex((end, i) => i && value <= end) - 1;
    if (at < 0) at = value <= inputRange[0] ? 0 : inputRange.length - 2;
    const fraction = easing((value - inputRange[at]) / (inputRange[at + 1] - inputRange[at]));
    return outputRange[at] + (outputRange[at + 1] - outputRange[at]) * fraction;
  });
}

export function animationClock() {
  let now = 0;
  const scheduled = new Set();
  const calls = [];
  class Value {
    constructor(value) { this.value = value; }
    get() {
      if (!this.active) return this.value;
      const { at, from, to, duration, easing } = this.active;
      const fraction = Math.min(1, Math.max(0, (now - at) / duration));
      return from + (to - from) * easing(fraction);
    }
    setValue(value) { this.active?.stop(); this.value = value; }
    interpolate(config) { return interpolate(() => this.get(), config); }
    stopAnimation(done) { this.active?.stop(); done?.(this.get()); }
  }
  const wait = (duration, start = () => {}, finish = () => {}) => {
    let event, callback;
    return {
      start(done) {
        callback = done; start();
        event = { at: now + duration, done: () => { scheduled.delete(event); event = null; finish(); callback?.({ finished: true }); } };
        scheduled.add(event);
      },
      stop() {
        if (!event) return;
        scheduled.delete(event); event = null; callback?.({ finished: false });
      },
    };
  };
  const timing = (value, config) => {
    const duration = config.duration ?? 500;
    let from;
    const animation = wait(duration, () => {
      from = value.get(); value.active?.stop();
      value.active = { at: now, from, to: config.toValue, duration, easing: config.easing ?? ((t) => t), stop: () => animation.stop() };
      calls.push({ at: now, duration, from, to: config.toValue, easing: config.easing });
    }, () => { value.value = config.toValue; value.active = null; });
    const stop = animation.stop;
    animation.stop = () => {
      value.value = value.get(); value.active = null; stop();
    };
    return animation;
  };
  const sequence = (items) => {
    let stopped = false, at = 0, done;
    const next = (result = { finished: true }) => {
      if (stopped) return;
      if (!result.finished || at === items.length) { done?.(result); return; }
      items[at++].start(next);
    };
    return { start(callback) { done = callback; next(); }, stop() { stopped = true; items[at - 1]?.stop(); done?.({ finished: false }); } };
  };
  const parallel = (items) => {
    let left = items.length, stopped = false, done;
    return { start(callback) {
      done = callback;
      if (!left) done?.({ finished: true });
      items.forEach((each) => each.start(({ finished }) => { if (!stopped && (!finished || --left === 0)) done?.({ finished }); }));
    }, stop() { stopped = true; items.forEach((each) => each.stop()); done?.({ finished: false }); } };
  };
  const arithmetic = (fn) => (...values) => node(() => fn(...values.map(number)));
  const Animated = { Value, timing, spring: (value, config) => timing(value, { ...config, duration: 0 }),
    delay: (duration) => wait(duration), sequence, parallel,
    loop: () => ({ start() {}, stop() {} }),
    add: arithmetic((a, b) => a + b), subtract: arithmetic((a, b) => a - b),
    multiply: arithmetic((a, b) => a * b), divide: arithmetic((a, b) => a / b),
    View: 'Animated.View', Text: 'Animated.Text' };
  const Easing = { cubic: (t) => t ** 3, linear: (t) => t, out: (fn) => (t) => 1 - fn(1 - t) };
  return { Animated, Easing, calls, get now() { return now; },
    tick(duration) {
      const end = now + duration;
      for (;;) {
        // Fractional stagger durations can accumulate a sub-nanosecond rounding error.
        const event = [...scheduled].filter((each) => each.at <= end + 1e-8).sort((a, b) => a.at - b.at)[0];
        if (!event) break;
        now = event.at; event.done();
      }
      now = end;
    },
    get pending() { return scheduled.size; },
  };
}

const initialClock = animationClock();
globalThis.cardNative = initialClock;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier in modules) return { url: 'data:text/javascript,' + encodeURIComponent(modules[specifier]), shortCircuit: true };
    if (/^\.\.?\//.test(specifier) && !/\.[a-z]+$/.test(specifier)) {
      for (const ext of ['.ts', '.tsx']) if (existsSync(new URL(specifier + ext, context.parentURL))) return next(specifier + ext, context);
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.endsWith('.tsx')) return { format: 'module', shortCircuit: true,
      source: ts.transpileModule(readFileSync(url.endsWith('/StatusCard.tsx') && process.env.TIDYIN_STATUS_CARD_BASELINE
        ? process.env.TIDYIN_STATUS_CARD_BASELINE : fileURLToPath(url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
      }).outputText };
    return next(url, context);
  },
});
const { useStatusCard } = await import('../src/StatusCard.tsx');

export function elements(tree) {
  if (!tree || typeof tree !== 'object') return [];
  return [tree, ...[tree.props?.children].flat(2).flatMap(elements)];
}
export function style(element) {
  return Object.assign({}, ...[element?.props.style].flat(3).filter(Boolean));
}
const labels = { backgroundOrganizing: '整理中…', backgroundOrganized: '完了 !', taskFailed: '失敗', close: '閉じる', failureCount: (n) => `${n}件` };
const same = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
export function statusCardHarness(initial, showScan = false) {
  // The imported native module keeps this clock, so isolate cases by draining/unmounting each harness.
  const clock = initialClock;
  const slots = [];
  let status = initial, value, index = 0, dirty = true, effects = [], mounted = true;
  globalThis.cardScan = { kind: 'idle', percent: 0 };
  globalThis.cardHooks = {
    state(initialValue) {
      const at = index++;
      if (!(at in slots)) {
        slots[at] = { value: typeof initialValue === 'function' ? initialValue() : initialValue };
        slots[at].set = (next) => {
          const result = typeof next === 'function' ? next(slots[at].value) : next;
          if (!Object.is(result, slots[at].value)) { slots[at].value = result; dirty = true; }
        };
      }
      return [slots[at].value, slots[at].set];
    },
    ref(initialValue) { return (slots[index++] ??= { current: initialValue }); },
    effect(start, deps) {
      const at = index++;
      if (same(slots[at]?.deps, deps)) return;
      effects.push(() => { slots[at]?.cleanup?.(); slots[at] = { deps, cleanup: start() }; });
    },
  };
  function render() {
    if (!mounted) return value;
    let limit = 30;
    do {
      if (!limit--) throw new Error('Unsettled status card render');
      dirty = false; index = 0; effects = [];
      // This loop is the test renderer: each iteration has the identical hook order.
      // eslint-disable-next-line react-hooks/rules-of-hooks
      value = useStatusCard(status, labels, showScan);
      effects.forEach((start) => start());
      clock.tick(0);
    } while (dirty);
    return value;
  }
  render();
  return { clock, get current() { return render(); },
    setStatus(next) { status = next; return render(); },
    tick(ms) { clock.tick(ms); return render(); },
    scan(kind, percent = 0) { globalThis.cardScan = { kind, percent }; return render(); },
    unmount() { mounted = false; slots.forEach((slot) => slot?.cleanup?.()); },
  };
}

export const pressable = (h) => elements(h.current.card).find((element) => element.type === 'Pressable');
export const frame = (h) => elements(h.current.card).find((element) => style(element).borderWidth === 0.5);
export const mark = (h) => elements(h.current.card).find((element) => style(element).width === 24 && style(element).height === 24);
export const label = (h) => elements(h.current.card).find((element) => element.type === 'Animated.Text');
