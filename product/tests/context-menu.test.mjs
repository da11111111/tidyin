import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { contextLongPressDelay, contextMenuLayout, contextPressRemainingDuration, contextPressStartDelay,
  contextPreviewStartDelay, contextPreviewPlacement, contextTargetScale } from '../src/contextMenuLayout.ts';
import { createContextPreviewTimeline } from '../src/contextPreviewTimeline.ts';

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const entry = source('../src/LibraryEntry.tsx');
const library = source('../app/index.tsx');
const preview = source('../src/LibraryPreview.tsx');
const styles = source('../src/libraryStyles.ts');
const cell = source('../src/LibraryCell.tsx');
const shade = source('../src/ContextMenuShade.tsx');
const host = source('../src/LibraryContextOverlay.tsx');
const animation = source('../src/contextPreviewAnimation.ts');

test('keeps item labels at the native default size and reserves space for the menu button', () => {
  assert.match(styles, /itemLabel: \{ fontSize: 14 \}/);
  assert.match(styles, /gridItemLabel: \{[^}]*paddingRight: 32/);
  assert.match(entry, /styles\.itemLabel, currentColumns !== 1 && !selected && !moving && styles\.gridItemLabel/);
});

test('raises only the active preview and its list cell above overlapping labels and actions', () => {
  assert.match(library, /CellRendererComponent=\{LibraryCell\}/);
  assert.match(library, /Math\.floor\(previewIndex \/ currentColumns\)/);
  assert.match(cell, /activeRow === index && styles\.active/);
  assert.match(cell, /zIndex: 2, overflow: 'visible'/);
  assert.match(styles, /previewLayer: \{ position: 'relative', zIndex: 2, overflow: 'visible' \}/);
  assert.match(entry, /currentColumns !== 1 && \{ width: '100%' \}, previewActive && styles\.previewLayer/);
  assert.match(entry, /<View collapsable=\{false\} style=\{\[styles\.fileName, previewActive && styles\.previewLayer\]\}>\{entry\}<\/View>/);
  assert.match(entry, /<View style=\{\[styles\.fileRow, styles\.caption\]\}>\{animatedPreview\}\{label\}<\/View>/);
  assert.match(entry, /<>\{animatedPreview\}\{label\}<\/>/);
  assert.match(entry, /setPreviewLayer\(previewIndex, false\)/);
});

test('opens the shared item menu from long press without force thresholds', () => {
  assert.doesNotMatch(entry, /Gesture\.ForceTouch\(\)|minForce/);
  assert.match(entry, /onLongPress=\{onContextLongPress\}/);
  assert.match(entry, /openContextMenu\(entryRef\.current, true\)/);
  assert.match(entry, /delayLongPress=\{contextLongPressDelay\}/);
  assert.match(entry, /const shouldSkipPress = \(\) => \{\s*return longPressActivated\.current/);
  assert.match(entry, /testID=\{\x60library\.actions\.\$\{item\.name\}\x60\}/);
  assert.match(entry, /id: 'select'/);
  assert.match(entry, /id: 'delete'/);
  assert.match(host, /action\.destructive \? '#FF453A'/);
});

test('keeps the measured target origin and places the menu inside the overlay', () => {
  assert.equal(contextTargetScale, 1.7);
  const layout = contextMenuLayout({ x: 0, y: 0, width: 100, height: 80 }, { x: 0, y: 0, width: 390, height: 800 }, 5);
  assert.deepEqual(layout.target, { left: 0, top: 0, width: 100, height: 80 });
  assert.ok(layout.menu.top >= 12 && layout.menu.left >= 12);
  const offset = contextMenuLayout({ x: 32, y: 120, width: 358, height: 60 }, { x: 8, y: 44, width: 390, height: 800 }, 5);
  assert.deepEqual(offset.target, { left: 24, top: 76, width: 358, height: 60 });
  assert.ok(offset.menu.left >= 12 && offset.menu.left + offset.menu.width <= 390 - 12);
  assert.ok(layout.menu.height > 0 && layout.menu.top + layout.menu.height <= 800 - 12);
  const constrained = contextMenuLayout({ x: 0, y: 0, width: 100, height: 80 },
    { x: 0, y: 0, width: 390, height: 200 }, 12);
  assert.ok(constrained.menu.height <= 200 - 32 && constrained.menu.top + constrained.menu.height <= 200 - 12);
});

test('places the menu beside the enlarged preview without covering it when space permits', () => {
  const frame = { x: 0, y: 0, width: 390, height: 800 };
  for (const y of [50, 600]) {
    const target = { x: 20, y, width: 100, height: 100 };
    const placement = contextPreviewPlacement(target, frame);
    const { menu } = contextMenuLayout(target, frame, 5, placement);
    const top = target.y + placement.translateY - target.height * (placement.scale - 1) / 2;
    const bottom = top + target.height * placement.scale;
    assert.ok(menu.top + menu.height <= top || menu.top >= bottom);
  }
});

test('moves previews only far enough to fit all list edges at 170%', () => {
  const viewport = { x: 20, y: 100, width: 390, height: 600 };
  assert.deepEqual(contextPreviewPlacement({ x: 25, y: 105, width: 100, height: 60 }, viewport), { scale: 1.7, translateX: 30, translateY: 16 });
  assert.deepEqual(contextPreviewPlacement({ x: 305, y: 635, width: 100, height: 60 }, viewport), { scale: 1.7, translateX: -30, translateY: -16 });
  assert.deepEqual(contextPreviewPlacement({ x: 155, y: 300, width: 100, height: 60 }, viewport), { scale: 1.7, translateX: 0, translateY: 0 });
  assert.deepEqual(contextPreviewPlacement({ x: 55, y: 121, width: 100, height: 60 }, viewport), { scale: 1.7, translateX: 0, translateY: 0 });
});

test('reduces scale only when the enlarged preview exceeds the list width or height', () => {
  const target = { x: 16, y: 100, width: 300, height: 180 };
  const viewport = { x: 0, y: 0, width: 390, height: 800 };
  const placement = contextPreviewPlacement(target, viewport);
  assert.equal(placement.scale, 1.3);
  assert.ok(Math.abs(placement.translateX - 29) < 1e-9);
  assert.equal(placement.translateY, 0);
  const layout = contextMenuLayout(target, viewport, 3, placement);
  assert.equal(layout.menu.left, 12);
  const taller = contextPreviewPlacement({ ...target, height: 400 }, viewport);
  assert.equal(taller.scale, 1.3);
  assert.ok(Math.abs(taller.translateX - 29) < 1e-9);
  assert.equal(taller.translateY, 0);
  assert.deepEqual(contextPreviewPlacement({ x: 100, y: 20, width: 50, height: 400 }, { ...viewport, y: 20, height: 300 }),
    { scale: 0.75, translateX: 0, translateY: -50 });
  assert.deepEqual(contextPreviewPlacement({ ...target, width: 0 }, viewport), { scale: 1, translateX: 0, translateY: 0 });
  assert.deepEqual(contextPreviewPlacement(target, { ...viewport, height: 0 }), { scale: 1, translateX: 0, translateY: 0 });
});

test('measures the visible list and target in window coordinates and invalidates stale geometry', () => {
  assert.match(library, /<View ref=\{listViewportRef\} collapsable=\{false\} style=\{\{ flex: 1 \}\} onLayout=/);
  assert.match(entry, /listViewportRef\.current\.measureInWindow\(\(vx, vy, vw, vh\)/);
  assert.match(entry, /target\.measureInWindow\(\(x, y, width, height\)/);
  assert.match(entry, /cached\?\.target === target && cached\.revision === revision && cached\.width === width && cached\.height === windowHeight/);
  assert.match(entry, /revision !== listGeometryRevision\.current/);
  assert.match(entry, /target !== entryRef\.current/);
  assert.match(library, /\+\+listGeometryRevision\.current/);
  assert.match(entry, /previousWindow\.current\.width === width && previousWindow\.current\.height === windowHeight/);
});

test('keeps the filename unscaled and shares one progress value for preview and shade', () => {
  const animated = entry.slice(entry.indexOf('const animatedPreview'), entry.indexOf('const content ='));
  assert.match(animated, /opacity: previewActive \? 0 : 1/);
  assert.match(host, /\{overlay\.preview\}/);
  assert.match(host, /translateX: overlay\.values\.x/);
  assert.match(host, /scale: overlay\.values\.scale/);
  assert.ok(host.indexOf('{overlay.preview}') < host.indexOf('<Animated.ScrollView'));
  assert.match(animated, /\{preview\}/);
  assert.doesNotMatch(animated, /\{label\}/);
  assert.match(animation, /scale: Animated\.add\(1, Animated\.multiply\(progress, scaleDelta\)\)/);
  assert.match(animation, /x: Animated\.multiply\(progress, xDelta\)/);
  assert.match(animation, /y: Animated\.multiply\(progress, yDelta\)/);
  assert.equal((shade.match(/opacity: Animated\.multiply\(values\.progress, 0\.42\)/g) ?? []).length, 4);
  assert.match(shade, /opacity: values\.progress/);
  assert.match(shade, /corners\.map/);
  assert.match(shade, /onPress=\{onDismiss\}/);
  assert.match(preview, /fadeDuration=\{0\}/);
  assert.match(preview, /overflow: 'hidden', borderRadius: 12/);
});

test('retains one overlay across recognition and freezes the preview until dismissal', () => {
  assert.doesNotMatch(entry, /<Modal/);
  assert.match(host, /useLayoutEffect\(\(\) => \{/);
  assert.match(host, /frameReady && !ready\.current/);
  assert.match(host, /frameReady && <Animated\.ScrollView/);
  assert.match(host, /inputRange: \[0, 0\.95, 1\], outputRange: \[0, 0, 1\]/);
  assert.match(host, /pointerEvents=\{interactive \? 'auto' : 'none'\}/);
  assert.match(host, /accessibilityElementsHidden=\{!interactive\}/);
  assert.match(entry, /if \(reduceMotion && pressStartedAt\.current !== null && !menuLocked\.current\) return/);
  assert.match(entry, /overlay\.present\(/);
  assert.match(entry, /overlay\.update\(overlayId, \{ interactive: true/);
  assert.match(entry, /previewValues\.progress\.stopAnimation\(\);\s*previewValues\.progress\.setValue\(1\)/);
  assert.match(entry, /animateContextPreview\(previewValues, 0, 100, reduceMotion/);
  assert.match(animation, /if \(reduceMotion \|\| duration <= 0\)/);
  assert.match(animation, /useNativeDriver: true/);
});

test('ends enlargement at recognition even when measurements arrive late', () => {
  assert.equal(contextLongPressDelay, 300);
  assert.equal(contextPreviewStartDelay, 200);
  assert.equal(contextPressStartDelay(1000, 1000), 200);
  assert.equal(contextPressStartDelay(1000, 1080), 120);
  assert.equal(contextPressStartDelay(1000, 1250), 0);
  assert.equal(contextPressRemainingDuration(1000, 1000), 300);
  assert.equal(contextPressRemainingDuration(1000, 1200), 100);
  assert.equal(contextPressRemainingDuration(1000, 1250), 50);
  assert.equal(contextPressRemainingDuration(1000, 1300), 0);
  assert.equal(contextPressRemainingDuration(1000, 1400), 0);
  assert.equal(contextPressRemainingDuration(1000, 990), 300);
});

test('cancels pending and already queued callbacks without affecting a newer gesture', () => {
  let now = 1000;
  const jobs = [];
  const cleared = [];
  const timeline = createContextPreviewTimeline({
    now: () => now,
    set: (callback, delay) => { const job = { callback, delay }; jobs.push(job); return job; },
    clear: (job) => cleared.push(job),
  });
  const durations = [];
  timeline.schedule(1000, false, (duration) => durations.push(duration));
  assert.equal(jobs[0].delay, 200);
  timeline.cancel();
  assert.deepEqual(cleared, [jobs[0]]);
  now = 1200;
  jobs[0].callback();
  assert.deepEqual(durations, []);
  timeline.schedule(1000, false, (duration) => durations.push(duration));
  assert.deepEqual(durations, [100]);
  now = 1250;
  timeline.schedule(1000, false, (duration) => durations.push(duration));
  timeline.schedule(1000, true, (duration) => durations.push(duration));
  timeline.schedule(null, false, (duration) => durations.push(duration));
  assert.deepEqual(durations, [100, 50, 0, 100]);
});
