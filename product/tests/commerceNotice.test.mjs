import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const settings = readFileSync(new URL('../app/settings.tsx', import.meta.url), 'utf8');

test('settings keeps the privacy policy, terms and contact rows', () => {
  for (const id of ['settings.privacy', 'settings.terms', 'settings.contact']) assert.ok(settings.includes(`testID="${id}"`), id);
});

test('the notice states what a seller cannot leave out, without a name or address', async () => {
  const { commerceNotice } = await import('../src/commerceNotice.ts');
  for (const language of ['ja', 'en']) assert.equal(commerceNotice(language).length, 9);
  const body = Object.fromEntries(commerceNotice('ja').map((item) => [item.title, item.body]));
  for (const title of ['返品・返金', '動作環境', '提供時期', '支払時期', '価格以外の費用']) assert.ok(body[title], title);
  assert.match(body['氏名・住所・電話番号'], /遅滞なく開示/);
  const podspec = readFileSync(new URL('../modules/tidyin-files/ios/TidyinFiles.podspec', import.meta.url), 'utf8');
  assert.match(podspec, /:ios, '16\.4'/);
  assert.ok(settings.includes('testID="settings.commerce-notice"'));
});
