import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('the status card centres its mark and label together', async () => {
  const source = await readFile(new URL('../src/StatusCard.tsx', import.meta.url), 'utf8');
  assert.match(source, /card: \{[^}]*justifyContent: 'center'/);
  // The dot takes only its own width, or the empty ring box would push the pair off centre.
  assert.match(source, /: <View style=\{\[styles\.dot, small\.kind === 'failed' && styles\.failedDot\]\} \/>\}/);
  assert.doesNotMatch(source, /besideDot/);
});

test('the status card is narrow and keeps one width', async () => {
  const source = await readFile(new URL('../src/StatusCard.tsx', import.meta.url), 'utf8');
  assert.match(source, /const CARD_WIDTH = 90;/);
  assert.match(source, /card: \{ width: CARD_WIDTH,/);
  assert.match(source, /numberOfLines=\{1\} adjustsFontSizeToFit/);
});
