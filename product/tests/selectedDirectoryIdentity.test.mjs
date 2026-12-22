import assert from 'node:assert/strict';
import test from 'node:test';
import { createSelectedFolderIdentityVerifier } from '../src/selectedDirectoryIdentity.ts';
import { createSelectedDirectoryDiscovery } from '../src/selectedDirectoryDiscovery.ts';

test('root with unavailable resource flags is freshly read within the active scope', async () => {
  let reads = 0;
  let active = true;
  const listing = { status: 'complete', rootId: 'root', label: 'root', entries: [] };
  const discovery = createSelectedDirectoryDiscovery({
    active: async () => active, signal: new AbortController().signal,
    validateIdentity: async () => false,
    snapshot: async () => ({ listing, identity: null }), revision: async () => 'revision',
    read: async () => { reads++; return listing; },
  });
  const result = await discovery.discover([], null);
  assert.equal(reads, 1);
  assert.equal(result.cached, false);
  assert.equal(await discovery.validate({ ...result, path: [], identity: null }), true);
  active = false;
  assert.equal(await discovery.validate({ ...result, path: [], identity: null }), false);
});

test('root provider failures cannot be presented as successful discovery', async () => {
  const discovery = createSelectedDirectoryDiscovery({
    active: async () => true, signal: new AbortController().signal,
    validateIdentity: async () => false, snapshot: async () => null, revision: async () => 'revision',
    read: async () => { throw new Error('access denied'); },
  });
  await assert.rejects(discovery.discover([], null), /Folder discovery failed/);
});

test('native validation rejection can use an exact scoped folder observation', async () => {
  const diagnostics = [];
  let observations = 0;
  const verify = createSelectedFolderIdentityVerifier({
    validate: async () => false,
    observe: async () => { observations++; return { state: 'present', fingerprint: 'folder:A' }; },
    report: (reason) => diagnostics.push(reason),
  });
  assert.equal(await verify(['a'], 'folder:A'), true);
  assert.equal(await verify(['a'], 'folder:A'), true);
  assert.deepEqual(diagnostics, ['identityValidationFallback']);
  assert.equal(observations, 2);

  let reads = 0;
  const discovery = createSelectedDirectoryDiscovery({
    active: async () => true, signal: new AbortController().signal,
    validateIdentity: verify, snapshot: async () => null, revision: async () => 'revision',
    read: async () => { reads++; throw new Error('provider denied access'); },
  });
  await assert.rejects(discovery.discover(['a'], 'folder:A'), (error) =>
    error.stage === 'discoveryProviderError' && error.cause.message === 'provider denied access');
  assert.equal(reads, 1);
});

test('missing, changed, unknown and exceptional observations fail closed with distinct diagnostics', async () => {
  for (const [observation, reason] of [
    [{ state: 'absent' }, 'identityAbsent'],
    [{ state: 'unknown' }, 'identityUnknown'],
    [{ state: 'present', fingerprint: null }, 'identityFingerprintMissing'],
    [{ state: 'present', fingerprint: 'folder:B' }, 'identityChanged'],
    [new Error('bridge'), 'identityObservationError'],
  ]) {
    const reasons = [];
    const verify = createSelectedFolderIdentityVerifier({
      validate: async () => false,
      observe: async () => { if (observation instanceof Error) throw observation; return observation; },
      report: (value) => reasons.push(value),
    });
    assert.equal(await verify(['a'], 'folder:A'), false);
    assert.deepEqual(reasons, [reason]);
  }
  const reasons = [];
  let observations = 0;
  const verify = createSelectedFolderIdentityVerifier({
    validate: async () => { throw new Error('bridge'); },
    observe: async () => { observations++; return { state: 'present', fingerprint: 'folder:A' }; },
    report: (reason) => reasons.push(reason),
  });
  assert.equal(await verify(['a'], 'folder:A'), false);
  assert.equal(observations, 0);
  assert.deepEqual(reasons, ['identityValidationError']);
});

test('root access and missing identities cannot be bypassed by observation', async () => {
  const reasons = [];
  let observations = 0;
  const verify = createSelectedFolderIdentityVerifier({
    validate: async () => false,
    observe: async () => { observations++; return { state: 'present', fingerprint: 'folder:A' }; },
    report: (reason) => reasons.push(reason),
  });
  assert.equal(await verify([], null), false);
  assert.equal(await verify(['a'], null), false);
  assert.equal(await verify(['a'], 'file:A'), false);
  assert.equal(observations, 0);
  assert.deepEqual(reasons, ['rootValidationRejected', 'identityNotProvided']);
});

test('snapshot, revision and provider failures have distinct anonymous stages', async () => {
  for (const [failed, stage] of [
    ['snapshot', 'discoverySnapshotError'],
    ['revision', 'discoveryRevisionError'],
    ['read', 'discoveryProviderError'],
  ]) {
    const ports = {
      active: async () => true, signal: new AbortController().signal,
      validateIdentity: async () => true, snapshot: async () => null,
      revision: async () => 'revision', read: async () => ({ status: 'incomplete' }),
    };
    ports[failed] = async () => { throw new Error('private provider detail'); };
    const discovery = createSelectedDirectoryDiscovery(ports);
    await assert.rejects(discovery.discover(['a'], 'folder:A'), (error) =>
      error.stage === stage && error.cause.message === 'private provider detail'
      && !error.message.includes('private'));
  }
});
