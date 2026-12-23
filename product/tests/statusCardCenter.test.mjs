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

test('the status card grows out of its mark and shrinks back into it', async () => {
  const source = await readFile(new URL('../src/StatusCard.tsx', import.meta.url), 'utf8');
  // Still drawn while it closes, after the status itself is gone.
  assert.match(source, /const drawn = small \? [\s\S]*?: kept;/);
  assert.match(source, /if \(finished && !present\) setKept\(undefined\);/);
  // The circle holds for a moment, both on the way in and on the way out.
  assert.match(source, /to\(1, 200\), Animated\.delay\(HOLD\), to\(2, 280\)/);
  assert.match(source, /to\(1, 200\), Animated\.delay\(CLOSE_HOLD\), to\(0, 150\)/);
  // The frame starts exactly the size of the mark, and nothing surrounds the lone mark.
  assert.match(source, /width: grow\(markSize, CARD_WIDTH\), height: grow\(markSize, CARD_HEIGHT\)/);
  assert.match(source, /inputRange: \[0, 1, 1\.01, 2\], outputRange: \[0, 0, 1, 1\]/);
  assert.match(source, /swap\.setValue\(0\);/);
  assert.match(source, /opacity: swap/);
});

test('the spinner and the result dot sit in the same place', async () => {
  const source = await readFile(new URL('../src/StatusCard.tsx', import.meta.url), 'utf8');
  // Both marks and every label take a slot of one size, so a shorter label cannot move the mark.
  assert.match(source, /markSlot: \{ width: RING, height: RING, alignItems: 'center', justifyContent: 'center' \}/);
  assert.match(source, /label: \{ width: LABEL_WIDTH, /);
  // The mark never travels: only the frame opens out from it and closes into it.
  assert.doesNotMatch(source, /translateX/);
  assert.match(source, /left: grow\(MARK_CENTER - markSize \/ 2, 0\), top: grow\(\(CARD_HEIGHT - markSize\) \/ 2, 0\)/);
});
