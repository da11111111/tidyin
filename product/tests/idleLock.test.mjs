import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const native = (name) => read(`../modules/tidyin-files/ios/${name}.swift`);

test('the idle lock can be turned off and leaving the app still locks', async () => {
  const [vault, security, screen, catalog] = await Promise.all([native('PinVault'), native('AppSecurity'),
    read('../app/security.tsx'), read('../src/localization.generated.json').then(JSON.parse)]);
  assert.equal(vault.match(/\[0\.0, 60\.0, 300\.0, 900\.0\]\.contains/g).length, 2);
  assert.match(security, /guard enabled, !locked, idleSeconds > 0, UIApplication\.shared\.applicationState == \.active/);
  const background = security.slice(security.indexOf('didEnterBackgroundNotification'));
  assert.doesNotMatch(background.slice(0, background.indexOf('didBecomeActiveNotification')), /idleSeconds/);
  assert.match(screen, /const seconds = \[60, 300, 900, 0\];/);
  assert.equal(catalog.ja.autoLockNever, 'なし');
  assert.equal(catalog.en.autoLockNever, 'Never');
});

test('playing a video and touching the viewer count as using the app', async () => {
  const [security, presentation, pager] = await Promise.all([native('AppSecurity'), native('MediaPresentation'),
    native('MediaPager')]);
  assert.match(security, /if viewerPlaying\?\(\) == true \{ lastActivity = TrashPurge\.continuousClockMs\(\); return \}/);
  assert.match(presentation, /AppSecurity\.shared\.viewerPlaying = \{ \[weak pager\] in pager\?\.isPlaying \?\? false \}/);
  assert.match(presentation, /navigation\.view\.addGestureRecognizer\(touches\)/);
  assert.match(presentation, /AppSecurity\.shared\.activity\(\)/);
  assert.match(pager, /var isPlaying: Bool \{ player\.map \{ \$0\.timeControlStatus != \.paused \} \?\? false \}/);
});
