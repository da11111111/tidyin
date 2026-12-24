import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// A stage the native side does not accept is dropped, and the device log silently lacks it.
test('every performance stage the app reports is accepted by the native log', () => {
  const native = source('modules/tidyin-files/ios/TidyinFilesModule.swift');
  const body = native.slice(native.indexOf('Function("recordPerformance")'));
  const allowed = [...body.match(/let allowed = \[([^\]]+)\]/)[1].matchAll(/"(\w+)"/g)].map((match) => match[1]);
  const queued = new RegExp(body.match(/range\(of: "(\^queue[^"]+)"/)[1]);

  const code = readdirSync(new URL('../src/', import.meta.url))
    .filter((name) => /\.tsx?$/.test(name)).map((name) => source(`src/${name}`)).join('\n');
  const named = [...code.matchAll(/(?:reportPerformance|measurePerformance)\('(\w+)'(\s*\+\s*kind)?/g)];
  const kinds = [...source('src/fileQueue.ts').match(/type Kind =([^;]+);/)[1].matchAll(/'(\w+)'/g)]
    .map((match) => match[1]);
  const stages = named.flatMap(([, stage, byKind]) => (byKind ? kinds.map((kind) => stage + kind) : [stage]));

  assert.ok(stages.includes('queueRunDelete') && stages.includes('bridgeRoundTrip'), 'the stages were found');
  assert.deepEqual(stages.filter((stage) => !allowed.includes(stage) && !queued.test(stage)), []);
});
