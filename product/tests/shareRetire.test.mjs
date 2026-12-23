// On a share nothing can be kept, so what an archive operation read is removed there for good.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const calls = [];
globalThis.device = { isSharedRoot: (root) => root === 'share', retireShareSources: async (root) => { calls.push(root); return 'partial'; },
  keepsNoTrash: async () => { throw new Error('asked about the trash'); } };
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './rootFiles') return { url: 'data:text/javascript,' + encodeURIComponent(
      ['isSharedRoot', 'retireShareSources', 'keepsNoTrash'].map((name) => `export const ${name} = (...args) => globalThis.device.${name}(...args);`).join('\n')), shortCircuit: true };
    if (specifier === './trash') return { url: 'data:text/javascript,' + encodeURIComponent(
      'export const trashSelected = async () => { throw new Error("used the trash"); }; export const purgeTrashEntry = async () => false;'), shortCircuit: true };
    if (/^\.\.?\//.test(specifier) && !/\.[a-z]+$/.test(specifier)) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});
const { retireSources } = await import('../src/retireSources.ts');

test('sources on a share are removed by the share, not through the trash', async () => {
  assert.equal(await retireSources({}, [{ rootId: 'share', path: [], name: 'a.zip' }]), 'partial');
  assert.deepEqual(calls, ['share']);
});
