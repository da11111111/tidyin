import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibraryPressGate } from '../src/libraryPressGate.ts';
import { createContextPreviewTimeline } from '../src/contextPreviewTimeline.ts';
import { traceInterval } from '../src/libraryInteractionTraceCore.ts';

test('late layout and queued timers wait for recognition, including scroll cancellation', () => {
  let time = 0;
  let queued;
  const starts = [];
  const timeline = createContextPreviewTimeline({ now: () => time, set: fn => (queued = fn), clear() {} });
  const start = duration => starts.push(duration);
  timeline.schedule(0, false, start);
  time = 606;
  queued();
  timeline.cancel();
  time = 637;
  timeline.schedule(0, false, start);
  assert.deepEqual(starts, []);
  timeline.schedule(0, true, start);
  assert.deepEqual(starts, [100]);
});

test('concurrent intervals report exactly one terminal event each', () => {
  let time = 1;
  const records = [];
  const begin = id => traceInterval((event, fields) => records.push([event, fields]), () => time, 'buttonGrid', id);
  const first = begin(1);
  const second = begin(2);
  time = 14;
  second(false);
  first(true);
  first(false);
  assert.deepEqual(records.map(([, f]) => [f.token, f.active, f.duration, f.ready]),
    [[1,true,undefined,undefined],[2,true,undefined,undefined],[2,false,13,false],[1,false,13,true]]);
});


test('movement before scroll notification cancels preview and action even after returning to origin', () => {
  const gate = createLibraryPressGate();
  const touch = {};
  const token = gate.begin(touch, { x: 20, y: 40 });
  assert.equal(gate.move(token, 21, 41), false);
  assert.equal(gate.move(token, 23, 41), true);
  assert.equal(gate.move(token, 20, 40), false);
  assert.equal(gate.recognize(token, touch), false);
  assert.equal(gate.shouldSkip(token), true);
  const next = gate.begin(touch, { x: 20, y: 40 });
  assert.equal(gate.move(token, 20, 80), false);
  assert.equal(gate.recognize(next, touch), true);
  assert.equal(gate.move(next, 20, 80), false);
});
