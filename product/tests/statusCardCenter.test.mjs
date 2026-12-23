import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('the status card centres its mark and label together', async () => {
  const source = await readFile(new URL('../src/StatusCard.tsx', import.meta.url), 'utf8');
  assert.match(source, /card: \{[^}]*justifyContent: 'center'/);
  // The dot takes only its own width, or the empty ring box would push the pair off centre.
  assert.match(source, /: <View style=\{\[styles\.dot, drawn\.kind === 'failed' && styles\.failedDot\]\} \/>\}/);
  assert.doesNotMatch(source, /besideDot/);
});

test('the status card is narrow and keeps one width', async () => {
  const source = await readFile(new URL('../src/StatusCard.tsx', import.meta.url), 'utf8');
  assert.match(source, /const CARD_WIDTH = 90;/);
  assert.match(source, /card: \{ width: CARD_WIDTH,/);
  assert.match(source, /numberOfLines=\{1\} adjustsFontSizeToFit/);
});

test('the status card unrolls and folds away, and fades when its mark changes', async () => {
  const source = await readFile(new URL('../src/StatusCard.tsx', import.meta.url), 'utf8');
  // Still drawn while it fades out, after the status itself is gone.
  assert.match(source, /const drawn = small \? [\s\S]*?: kept;/);
  assert.match(source, /if \(finished && !present\) setKept\(undefined\);/);
  assert.match(source, /width: appear\.interpolate\(\{ inputRange: \[0, 1\], outputRange: \[0, CARD_WIDTH\] \}\)/);
  assert.match(source, /swap\.setValue\(0\);/);
  assert.match(source, /opacity: swap/);
});

test('the status card opens from its middle and closes back into it', async () => {
  const source = await readFile(new URL('../src/StatusCard.tsx', import.meta.url), 'utf8');
  // Both the narrowing window and the card inside it are centred, so both edges move.
  assert.match(source, /slot: \{[^}]*alignItems: 'center', justifyContent: 'center'/);
  assert.match(source, /reveal: \{ overflow: 'hidden', alignItems: 'center', justifyContent: 'center' \}/);
  assert.match(source, /height: appear\.interpolate\(\{ inputRange: \[0, 1\], outputRange: \[0, CARD_HEIGHT\] \}\)/);
});
