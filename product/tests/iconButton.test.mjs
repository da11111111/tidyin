import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('icon buttons are the icon alone, with no filled or outlined box', async () => {
  const source = await readFile(new URL('../src/ui.tsx', import.meta.url), 'utf8');
  const button = source.slice(source.indexOf('function IconButton'), source.indexOf('function SettingsGroup'));
  assert.doesNotMatch(button, /backgroundColor|borderColor/);
  assert.match(button, /selected \? colors\.primary : colors\.text/);
  assert.doesNotMatch(source.match(/\n  icon: \{[^}]*\}/)[0], /border|background/i);
});
