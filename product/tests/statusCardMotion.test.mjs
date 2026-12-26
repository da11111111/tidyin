import assert from 'node:assert/strict';
import test from 'node:test';
import { frame, mark, number, statusCardHarness, style } from './statusCardTestHarness.mjs';

const done = { kind: 'done', title: 'done', actions: [] };
const running = { kind: 'running', label: 'working', percent: 12, title: '', detail: '', actions: [] };
const cubicOut = (t) => 1 - (1 - t) ** 3;
const near = (actual, expected, epsilon = 1e-7) => assert.ok(Math.abs(actual - expected) < epsilon, `${actual} != ${expected}`);
function geometry(h) {
  return Object.fromEntries(['left', 'top', 'width', 'height', 'borderRadius', 'opacity'].map((key) => [key, number(style(frame(h))[key])]));
}
const scale = (h) => number(style(mark(h)).transform[0].scale);

for (const [name, status, diameter] of [['result', done, 12], ['spinner', running, 24]]) {
  test(`${name}: horizontal expansion leads, vertical starts at 25%, and corners blend from 60%`, () => {
    const h = statusCardHarness(status);
    h.tick(450);
    let elapsed = 0;
    for (const fraction of [0, 0.125, 0.25, 0.4, 0.6, 0.8, 1]) {
      h.tick(fraction * 280 - elapsed); elapsed = fraction * 280;
      const shape = geometry(h);
      const x = cubicOut(fraction);
      const y = fraction <= 0.25 ? 0 : cubicOut((fraction - 0.25) / 0.75);
      const height = diameter + (36 - diameter) * y;
      const corner = fraction <= 0.6 ? 0 : cubicOut((fraction - 0.6) / 0.4);
      near(shape.left, (17 - diameter / 2) * (1 - x));
      near(shape.width, diameter + (90 - diameter) * x);
      near(shape.top, (36 - diameter) / 2 * (1 - y));
      near(shape.height, height);
      near(shape.borderRadius, height / 2 * (1 - corner) + 10 * corner);
      assert.ok(shape.width >= shape.height);
      near(scale(h), 1);
    }
    h.unmount();
  });

  test(`${name}: right-edge distance gates the fixed left and vertical edges, with a circle at 200ms`, () => {
    const h = statusCardHarness(status);
    h.tick(730); h.setStatus(undefined);
    const gate = (1 - Math.cbrt(0.3)) * 200;
    h.tick(gate - 0.0001);
    let shape = geometry(h);
    near(shape.left, 0); near(shape.top, 0); near(shape.height, 36);
    h.tick(0.0001);
    shape = geometry(h);
    const targetRight = 17 + diameter / 2;
    near((90 - (shape.left + shape.width)) / (90 - targetRight), 0.7);
    near(shape.left, 0); near(shape.top, 0); near(shape.height, 36);
    h.tick(0.001);
    shape = geometry(h);
    assert.ok(shape.left > 0); assert.ok(shape.top > 0); assert.ok(shape.height < 36);
    h.tick(200 - gate - 0.002);
    shape = geometry(h);
    near(shape.opacity, 1);
    near(shape.left + shape.width / 2, 17);
    near(shape.top + shape.height / 2, 18);
    near(shape.width, diameter); near(shape.height, diameter); near(shape.borderRadius, diameter / 2);
    h.tick(0.001);
    shape = geometry(h);
    near(shape.width, diameter); near(shape.height, diameter); near(shape.borderRadius, diameter / 2); near(shape.opacity, 0);
    h.unmount();
  });

  test(`${name}: all shrinking edges are monotone and radius stays inside the frame`, () => {
    const h = statusCardHarness(status);
    h.tick(730); h.setStatus(undefined);
    let previous = geometry(h);
    for (let elapsed = 1; elapsed <= 200; elapsed++) {
      h.tick(1);
      const shape = geometry(h);
      assert.ok(shape.left >= previous.left - 1e-8);
      assert.ok(shape.top >= previous.top - 1e-8);
      assert.ok(shape.left + shape.width <= previous.left + previous.width + 1e-8);
      assert.ok(shape.top + shape.height <= previous.top + previous.height + 1e-8);
      assert.ok(shape.width > 0 && shape.height > 0 && shape.borderRadius > 0);
      assert.ok(shape.borderRadius <= Math.min(shape.width, shape.height) / 2 + 1e-8);
      previous = shape;
    }
    h.unmount();
  });
}

test('disappearance waits for the frame and hold, then scales 1 → 1.12 → 0 in 30 + 120ms with cubic easing', () => {
  const h = statusCardHarness(done);
  h.tick(730); h.setStatus(undefined); h.tick(200);
  near(geometry(h).opacity, 0); near(scale(h), 1);
  h.tick(180); near(scale(h), 1);
  h.tick(15); near(scale(h), 1 + 0.12 * cubicOut(0.5));
  h.tick(15); near(scale(h), 1.12);
  h.tick(30); near(scale(h), 1.12 * (1 - cubicOut(0.25)));
  assert.equal(style(mark(h)).opacity, undefined);
  // Existing content crossfade has settled and does not become a disappearance fade.
  const content = h.current.card.props.children.props.children[1];
  near(number(style(content).opacity), 1);
  h.tick(89); assert.ok(h.current.card); assert.ok(scale(h) > 0);
  h.tick(1); assert.equal(h.current.card, null);
  h.unmount();
});

test('every expansion and removal phase can reverse without a geometry or scale jump', () => {
  for (const opening of [50, 300, 500, 700, 730]) {
    for (const closing of [40, 199, 220, 399, 450, 529]) {
      const h = statusCardHarness(done);
      h.tick(opening);
      let before = geometry(h), markBefore = scale(h);
      h.setStatus(undefined);
      assert.deepEqual(geometry(h), before); near(scale(h), markBefore);
      h.tick(closing);
      before = geometry(h); markBefore = scale(h);
      h.setStatus(done);
      assert.deepEqual(geometry(h), before); near(scale(h), markBefore);
      h.tick(730); assert.ok(h.current.card); near(geometry(h).width, 90); near(scale(h), 1);
      h.tick(1000); assert.ok(h.current.card);
      h.unmount();
    }
  }
});

test('unmount cancels delayed animation work and completion callbacks', () => {
  const h = statusCardHarness(done);
  h.tick(470); h.setStatus(undefined); h.tick(70);
  h.unmount();
  assert.equal(h.clock.pending, 0);
  h.clock.tick(1000);
  assert.equal(h.clock.pending, 0);
});
