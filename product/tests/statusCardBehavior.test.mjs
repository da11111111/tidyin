import assert from 'node:assert/strict';
import test from 'node:test';
import { elements, frame, label, mark, number, pressable, statusCardHarness, style } from './statusCardTestHarness.mjs';

const done = { kind: 'done', title: 'finished', actions: [] };
const running = { kind: 'running', label: 'Import', percent: 42, title: 'Importing', detail: 'Working', actions: [] };
const failed = { kind: 'failed', items: [{ key: 'x', title: 'Broken', detail: 'Reason', actions: [], dismiss() {} }] };
const closeEnough = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);

test('status visibility, priority, label, progress and accessibility stay unchanged', () => {
  const h = statusCardHarness(undefined, true);
  assert.equal(h.current.card, null);
  h.scan('running', 31);
  assert.equal(label(h).props.children, '整理中…');
  assert.equal(pressable(h).props.accessibilityLabel, '整理中… 31%');
  h.setStatus(running);
  assert.equal(label(h).props.children, 'Import');
  assert.equal(pressable(h).props.accessibilityLabel, 'Import 42%');
  assert.equal(elements(h.current.card).find((e) => e.type?.name === 'ProgressRing').props.percent, 42);
  h.setStatus(done);
  assert.equal(label(h).props.children, '完了 !');
  assert.equal(pressable(h).props.disabled, true);
  h.setStatus(failed);
  assert.equal(label(h).props.children, '失敗');
  assert.equal(pressable(h).props.testID, 'library.notice');
  assert.equal(pressable(h).props.disabled, false);
  h.unmount();
});

test('the mark appears for 200ms, rests 250ms and the frame opens in 280ms', () => {
  const h = statusCardHarness(done);
  h.tick(200);
  closeEnough(number(style(mark(h)).transform[0].scale), 1);
  closeEnough(number(style(frame(h)).opacity), 0);
  h.tick(250);
  closeEnough(number(style(frame(h)).opacity), 0);
  h.tick(280);
  const shape = style(frame(h));
  for (const [key, expected] of Object.entries({ left: 0, top: 0, width: 90, height: 36, borderRadius: 10, opacity: 1 })) closeEnough(number(shape[key]), expected);
  const small = style(pressable(h));
  assert.equal(small.width, 90); assert.equal(small.height, 36);
  // Fixed row: PAD 5 + ring slot 12 = 17, with vertical centre at 18.
  assert.equal(small.paddingHorizontal + style(mark(h)).width / 2, 17);
  assert.equal(style(mark(h)).height / 2 + (small.height - style(mark(h)).height) / 2, 18);
  assert.equal(style(label(h)).width, 50);
  h.unmount();
});

test('removed status keeps its content through 200ms close, 180ms rest and 150ms disappearance', () => {
  const h = statusCardHarness(done);
  h.tick(730); h.setStatus(undefined);
  assert.equal(label(h).props.children, '完了 !');
  h.tick(200);
  closeEnough(number(style(frame(h)).opacity), 0);
  h.tick(180);
  closeEnough(number(style(mark(h)).transform[0].scale), 1);
  h.tick(149);
  assert.ok(h.current.card);
  h.tick(1);
  assert.equal(h.current.card, null);
  h.unmount();
});

test('a replacement status cancels removal and keeps the new content', () => {
  const h = statusCardHarness(done);
  h.tick(730); h.setStatus(undefined); h.tick(400);
  h.setStatus(running); h.tick(730);
  assert.equal(label(h).props.children, 'Import');
  assert.equal(pressable(h).props.accessibilityRole, 'button');
  closeEnough(number(style(frame(h)).width), 90);
  h.tick(1000);
  assert.ok(h.current.card);
  h.unmount();
});

test('details open in the same place, track live content, and close in 160ms', () => {
  const h = statusCardHarness(running);
  h.tick(730);
  h.current.header.onLayout({ nativeEvent: { layout: { x: 5, y: 20, height: 36 } } });
  h.current.card.props.onLayout({ nativeEvent: { layout: { x: 100, y: 0 } } });
  assert.equal(h.current.headerBottom, 56);
  pressable(h).props.onPress();
  let panel = h.current.panel;
  assert.ok(panel);
  const body = elements(panel).find((e) => e.props.onLayout);
  body.props.onLayout({ nativeEvent: { layout: { height: 130 } } });
  panel = h.current.panel;
  const grown = elements(panel).find((e) => style(e).overflow === 'hidden');
  closeEnough(number(style(grown).width), 366);
  closeEnough(number(style(grown).height), 130);
  assert.equal(elements(panel).find((e) => e.props.accessibilityRole === 'header').props.children, 'Importing');
  h.setStatus({ ...running, title: 'New progress', percent: 80 });
  assert.equal(elements(h.current.panel).find((e) => e.props.accessibilityRole === 'header').props.children, 'New progress');
  elements(h.current.panel).find((e) => e.type === 'Pressable' && e.props.accessibilityLabel === '閉じる').props.onPress();
  assert.equal(h.current.panel.props.pointerEvents, 'none');
  h.tick(159); assert.ok(h.current.panel);
  h.tick(1); assert.equal(h.current.panel, null);
  h.unmount();
});

test('background scan is opt-in and plain success cannot open details', () => {
  const h = statusCardHarness(undefined, false);
  h.scan('running', 9); assert.equal(h.current.card, null);
  h.setStatus(done); h.tick(730);
  assert.equal(pressable(h).props.accessibilityRole, 'text');
  assert.equal(pressable(h).props.disabled, true);
  assert.equal(h.current.panel, null);
  h.unmount();
});

test('a new mark kind during removal keeps its original diameter, centre and 220ms content crossfade', () => {
  const h = statusCardHarness(running);
  h.tick(730); h.setStatus(undefined); h.tick(100);
  h.setStatus(done);
  const dot = elements(h.current.card).find((element) => style(element).backgroundColor === 'systemGreen');
  assert.equal(style(dot).width, 12); assert.equal(style(dot).height, 12);
  assert.equal(style(pressable(h)).paddingHorizontal + style(mark(h)).width / 2, 17);
  assert.equal(style(pressable(h)).height / 2, 18);
  const content = () => h.current.card.props.children.props.children[1];
  closeEnough(number(style(content()).opacity), 0);
  h.tick(220); closeEnough(number(style(content()).opacity), 1);
  h.tick(510);
  assert.equal(label(h).props.children, '完了 !');
  closeEnough(number(style(frame(h)).width), 90);
  h.setStatus(undefined); h.tick(200);
  closeEnough(number(style(frame(h)).width), 12);
  closeEnough(number(style(frame(h)).height), 12);
  closeEnough(number(style(frame(h)).left) + 6, 17);
  closeEnough(number(style(frame(h)).top) + 6, 18);
  h.unmount();
});
