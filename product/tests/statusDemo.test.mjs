import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { statusDemo } from '../src/statusDemo.ts';

const text = { running: 'r', done: 'd', failed: 'f', detail: 'x' };

test('a trial card runs to the end, then shows success and goes away by itself', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  statusDemo.start('done', text);
  assert.equal(statusDemo.state().kind, 'running');
  for (let step = 0; step < 10; step++) t.mock.timers.tick(300);
  assert.equal(statusDemo.state().kind, 'done');
  t.mock.timers.tick(2000);
  assert.equal(statusDemo.state(), undefined);
});

test('a trial failure stays until it is closed, and a new trial replaces the old one', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  statusDemo.start('done', text);
  statusDemo.start('failed', text);
  for (let step = 0; step < 30; step++) t.mock.timers.tick(300);
  assert.equal(statusDemo.state().kind, 'failed');
  statusDemo.state().failure.dismiss();
  assert.equal(statusDemo.state(), undefined);
});

test('the trial buttons exist only in development and the home screen shows the card', async () => {
  const settings = await readFile(new URL('../app/settings.tsx', import.meta.url), 'utf8');
  assert.ok(settings.indexOf('statusDemo.start(') > settings.indexOf('{__DEV__ && <>'));
  const home = await readFile(new URL('../src/useLibraryStatus.ts', import.meta.url), 'utf8');
  assert.match(home, /combineStatus\(demo \?\? task,/);
});
