import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { contextLongPressDelay, contextMenuLayout, contextPressRemainingDuration, contextPressStartDelay,
  contextPreviewStartDelay, contextPreviewPlacement, contextTargetScale } from '../src/contextMenuLayout.ts';
import { createContextPreviewTimeline } from '../src/contextPreviewTimeline.ts';
import { createContextMeasurementGuard } from '../src/contextMenuMeasurement.ts';
import { createPendingLibraryPress } from '../src/pendingLibraryPress.ts';
import { createLibraryPressGate } from '../src/libraryPressGate.ts';
import { createLibraryScrollCoordinator } from '../src/libraryScrollCoordinator.ts';

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const entry = source('../src/LibraryEntry.tsx');
const menu = source('../src/useLibraryContextMenu.ts');
const actions = source('../src/libraryEntryActions.ts');
const scroll = source('../src/libraryScrollCoordinator.ts');
const library = source('../app/index.tsx');
const preview = source('../src/LibraryPreview.tsx');
const styles = source('../src/libraryStyles.ts');
const cell = source('../src/LibraryCell.tsx');
const shade = source('../src/ContextMenuShade.tsx');
const host = source('../src/LibraryContextOverlay.tsx');
const animation = source('../src/contextPreviewAnimation.ts');

test('keeps item labels at the native default size and centred under a card', () => {
  assert.match(styles, /itemLabel: \{ fontSize: 14 \}/);
  assert.match(styles, /gridItemLabel: \{[^}]*textAlign: 'center'/);
  assert.match(entry, /styles\.itemLabel, currentColumns !== 1 && styles\.gridItemLabel/);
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
  assert.match(menu, /setPreviewLayer\(previewIndex, false\)/);
});

test('opens the shared item menu from long press without force thresholds', () => {
  assert.doesNotMatch(entry, /Gesture\.ForceTouch\(\)|minForce/);
  assert.match(entry, /onLongPress=\{selecting \? undefined : onContextLongPress\}/);
  assert.match(menu, /openContextMenu\(entryRef\.current, true\)/);
  assert.match(entry, /delayLongPress=\{contextLongPressDelay\}/);
  assert.match(menu, /pressGate\.shouldSkip\(activePressToken\.current\)/);
  assert.match(entry, /testID=\{\x60library\.actions\.\$\{item\.name\}\x60\}/);
  assert.match(actions, /id: 'select'/);
  assert.match(actions, /id: 'delete'/);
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
  assert.match(library, /<View ref=\{listViewportRef\} collapsable=\{false\} style=\{\{ flex: 1, marginHorizontal: -12 \}\} onLayout=/);
  assert.match(menu, /listViewportRef\.current\.measureInWindow\(\(vx, vy, vw, vh\)/);
  assert.match(menu, /target\.measureInWindow\(\(x, y, width, height\)/);
  assert.match(menu, /cached\?\.target === target && cached\.revision === revision && cached\.width === width && cached\.height === windowHeight/);
  assert.match(menu, /revision !== listGeometryRevision\.current/);
  assert.match(menu, /target !== entryRef\.current/);
  assert.match(scroll, /\+\+geometryRevision\.current/);
  assert.match(menu, /previousWindow\.current\.width === width && previousWindow\.current\.height === windowHeight/);
});

test('keeps the filename unscaled and shares one progress value for preview and shade', () => {
  const animated = entry.slice(entry.indexOf('const animatedPreview'), entry.indexOf('const content ='));
  assert.match(animated, /<Animated\.View/);
  assert.doesNotMatch(host, /\{overlay\.preview\}/);
  assert.match(animated, /translateX: previewValues\.x/);
  assert.match(animated, /scale: previewValues\.scale/);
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
  assert.match(menu, /if \(reduceMotion && pressStartedAt\.current !== null && !menuLocked\.current\) return/);
  assert.match(menu, /overlay\.present\(/);
  assert.match(menu, /overlay\.update\(overlayId, \{ interactive: true/);
  assert.match(menu, /previewValues\.progress\.stopAnimation\(\);\s*previewValues\.progress\.setValue\(1\)/);
  assert.match(menu, /animateContextPreview\(previewValues, 0, 100, reduceMotion/);
  assert.match(animation, /if \(reduceMotion \|\| duration <= 0\)/);
  assert.match(animation, /useNativeDriver: true/);
});

test('the preview starts at 200ms and is full size when the press is recognized at 400ms', () => {
  assert.equal(contextLongPressDelay, 400);
  assert.equal(contextPreviewStartDelay, 200);
  assert.equal(contextPressStartDelay(1000, 1000), 200);
  assert.equal(contextPressStartDelay(1000, 1150), 50);
  assert.equal(contextPressRemainingDuration(1000, 1200), 200);
  assert.equal(contextPressRemainingDuration(1000, 1250), 150);
  assert.equal(contextPressRemainingDuration(1000, 1400), 0);
});

test('cancels pending callbacks and waits for recognition', () => {
  let now = 1000;
  const jobs = [];
  const timeline = createContextPreviewTimeline({
    now: () => now,
    set: (callback, delay) => { const job = { callback, delay }; jobs.push(job); return job; },
    clear: () => {},
  });
  const durations = [];
  timeline.schedule(1000, false, duration => durations.push(duration));
  assert.equal(jobs[0].delay, 200);
  timeline.cancel();
  now = 1400;
  jobs[0].callback();
  assert.deepEqual(durations, []);
  timeline.schedule(1000, false, duration => durations.push(duration));
  assert.deepEqual(durations, []);
  timeline.schedule(1000, true, duration => durations.push(duration));
  assert.deepEqual(durations, [100]);
});

test('ignores measurements from a cancelled press, a recycled cell, or a moved list', () => {
  const guard = createContextMeasurementGuard();
  const first = {};
  const recycled = {};
  const pending = guard.capture(first, 7);
  assert.equal(guard.accepts(pending, first, 7), true);
  assert.equal(guard.accepts(pending, recycled, 7), false);
  assert.equal(guard.accepts(pending, first, 8), false);

  const next = guard.capture(first, 7);
  assert.equal(guard.accepts(pending, first, 7), false);
  assert.equal(guard.accepts(next, first, 7), true);
  guard.invalidate();
  assert.equal(guard.accepts(next, first, 7), false);
});

test('a delayed native measurement cannot open a menu after cancellation', async () => {
  const guard = createContextMeasurementGuard();
  const target = {};
  const capture = guard.capture(target, 3);
  let finish;
  const nativeMeasurement = new Promise((resolve) => { finish = resolve; });
  let opened = false;
  const callback = nativeMeasurement.then(() => {
    if (guard.accepts(capture, target, 3)) opened = true;
  });
  guard.invalidate();
  finish();
  await callback;
  assert.equal(opened, false);
});

test('scroll start immediately cancels a released press during its preview close', () => {
  const pendingPresses = createPendingLibraryPress();
  const gate = createLibraryPressGate();
  const guard = createContextMeasurementGuard();
  const target = {};
  const gesture = {};
  const token = gate.begin(gesture);
  const measurement = guard.capture(target, 4);
  let closeAnimationPending = false;
  let overlayVisible = true;
  let resetCount = 0;
  pendingPresses.register(() => {
    if (!gate.cancel(token, true)) return;
    guard.invalidate();
    closeAnimationPending = false;
    overlayVisible = false;
    resetCount++;
  });

  assert.equal(gate.release(token), true);
  closeAnimationPending = true;
  pendingPresses.cancelPending();

  assert.equal(closeAnimationPending, false);
  assert.equal(overlayVisible, false);
  assert.equal(resetCount, 1);
  assert.equal(guard.accepts(measurement, target, 4), false);
  assert.equal(gate.recognize(token, gesture), false);
  assert.equal(gate.shouldSkip(token), true);
});

test('short tap release still allows its row action unless scroll cancels it', () => {
  const gate = createLibraryPressGate();
  const tapped = gate.begin({});
  assert.equal(gate.release(tapped), true);
  assert.equal(gate.shouldSkip(tapped), false);
  gate.complete(tapped);
  assert.equal(gate.shouldSkip(tapped), false);

  const moved = gate.begin({});
  assert.equal(gate.release(moved), true);
  assert.equal(gate.cancel(moved, true), true);
  assert.equal(gate.shouldSkip(moved), true);
});

test('a recognized long press releases scroll cancellation and retains its menu lock', () => {
  const pendingPresses = createPendingLibraryPress();
  const gate = createLibraryPressGate();
  const scroll = createLibraryScrollCoordinator();
  const owner = Symbol('recognized-menu');
  const gesture = {};
  const token = gate.begin(gesture);
  let cancelled = false;
  const release = pendingPresses.register(() => { cancelled = gate.cancel(token, true); });

  assert.equal(gate.recognize(token, gesture), true);
  release();
  scroll.scroll([], 160);
  scroll.setMenuOwner(owner, true);
  pendingPresses.cancelPending();

  assert.equal(cancelled, false);
  assert.equal(scroll.scroll([], 190), 160);
  assert.equal(scroll.lockedOffset, 160);
  assert.equal(gate.shouldSkip(token), true);
  scroll.setMenuOwner(owner, false);
});

test('a delayed long press from an earlier touch cannot recognize the new touch', () => {
  const gate = createLibraryPressGate();
  const oldEvent = {};
  const newEvent = {};
  const oldToken = gate.begin(oldEvent);
  gate.cancel(oldToken);
  const newToken = gate.begin(newEvent);
  assert.equal(gate.recognize(newToken, oldEvent), false);
  assert.equal(gate.recognize(newToken, newEvent), true);
});

test('the menu keeps one width whatever the size of the card', () => {
  const viewport = { x: 0, y: 0, width: 390, height: 800 };
  const widths = [60, 120, 180, 358].map((width) => contextMenuLayout({ x: 8, y: 100, width, height: 80 }, viewport, 5).menu.width);
  assert.deepEqual(widths, [250, 250, 250, 250]);
  assert.equal(contextMenuLayout({ x: 8, y: 100, width: 100, height: 80 }, { ...viewport, width: 240 }, 5).menu.width, 216);
});

// The shade paints the corners around the lifted picture, so it must round them as the picture does.
test('the corner shade uses the same radius as the preview it surrounds', async () => {
  const { gridPreviewRadius, listPreviewRadius } = await import('../src/contextMenuLayout.ts');
  const preview = source('../src/LibraryPreview.tsx');
  assert.match(preview, new RegExp(`preview: \\{[^}]*borderRadius: ${listPreviewRadius} \\}`));
  assert.match(preview, new RegExp(`gridPreview: \\{ borderRadius: ${gridPreviewRadius} \\}`));
  assert.match(shade, /Math\.min\(cornerRadius, target\.width \/ 2, target\.height \/ 2\)/);
  assert.match(source('../src/LibraryEntry.tsx'), /previewRadius: currentColumns === 1 \? listPreviewRadius : gridPreviewRadius/);
  assert.match(source('../src/MediaGrid.tsx'), /previewRadius: gridPreviewRadius/);
});
