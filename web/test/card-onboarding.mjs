import assert from 'node:assert/strict';
import test from 'node:test';
import { createCardOnboarding } from '../card-onboarding.js';

const ownerId = 'example-owner';
const payer = '8DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
const other = '9DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';

function fixture() {
  let local = null, link = null, supported = true, eligibility = 'required';
  let linkReads = 0, creates = 0;
  const accounts = {
    read: (owner) => { assert.equal(owner, ownerId); return local; },
    create: (owner, options) => {
      assert.equal(owner, ownerId); assert.equal(options.linkedPayer, null); creates++;
      local = { payer, backupChecked: false };
    },
    verifyBackup: (owner, file, passphrase) => {
      assert.equal(owner, ownerId); assert.equal(file, 'example-encrypted-file'); assert.equal(passphrase, 'example-only');
      local = { ...local, backupChecked: true };
    },
    restore: (owner, { expectedPayer, preserveExistingDraft }) => {
      assert.equal(owner, ownerId); assert.equal(expectedPayer, payer);
      if (local?.payer === other) assert.equal(preserveExistingDraft, true);
      const retainedDraftPayer = local?.payer === other ? other : undefined;
      local = { payer, backupChecked: true };
      return { ...local, retainedDraftPayer };
    },
    signLink: (owner, challenge) => {
      assert.equal(owner, ownerId); assert.equal(challenge.payer, local.payer);
      return 'example-scoped-proof';
    },
  };
  return {
    onboarding: () => createCardOnboarding({ ownerId, accounts, readEligibility: () => eligibility,
      getLink: () => { linkReads++; return link; }, beginLink: (address) => ({ payer: address }),
      completeLink: (proof) => {
        assert.equal(proof, 'example-scoped-proof'); link = { ownerId, payer }; return link;
      }, canUsePasskey: () => supported }),
    approve: () => { eligibility = 'eligible'; },
    unsupported: () => { supported = false; },
    link: (owner = ownerId) => { link = { ownerId: owner, payer }; },
    draft: () => { local = { payer: other, backupChecked: true }; },
    created: () => creates,
    linkChecked: () => linkReads,
  };
}

test('check eligibility first and resume each saved setup step without a second account', async () => {
  const f = fixture();
  assert.deepEqual(await f.onboarding().read(), { state: 'eligibility', eligibility: 'required' });
  await assert.rejects(f.onboarding().createAccount(), /eligibility/);
  assert.equal(f.linkChecked(), 0);
  f.approve();
  assert.equal((await f.onboarding().createAccount()).state, 'backup');
  assert.equal((await f.onboarding().read()).state, 'backup');
  await assert.rejects(f.onboarding().createAccount(), /current card account setup/);
  assert.equal(f.created(), 1);
  assert.equal((await f.onboarding().verifyBackup('example-encrypted-file', 'example-only')).state, 'link');
  assert.equal((await f.onboarding().linkAccount()).state, 'ready');
});

test('restore uses the already linked address and passkey failures cannot create or replace it', async () => {
  const f = fixture();
  f.approve(); f.link(); f.draft();
  assert.equal((await f.onboarding().read()).state, 'restore');
  assert.equal((await f.onboarding().read()).previousDraft, other);
  const restored = await f.onboarding().restoreAccount({ file: 'example-encrypted-file', preserveExistingDraft: true });
  assert.equal(restored.state, 'ready');
  assert.equal(restored.retainedDraftPayer, other);
  f.unsupported();
  assert.equal((await f.onboarding().read()).state, 'passkey-unavailable');
  await assert.rejects(f.onboarding().restoreAccount({ file: 'example-encrypted-file' }), /supported passkey/);
  f.link('different-owner');
  await assert.rejects(f.onboarding().read(), /verified card account/);
  assert.equal(f.created(), 0);
});

test('a closed setup context never starts a server link after local recovery', async () => {
  const lifecycle = new AbortController();
  const onboarding = createCardOnboarding({ ownerId, signal: lifecycle.signal,
    accounts: { read: () => null, restore: async () => { lifecycle.abort(); return { payer }; } },
    readEligibility: () => 'eligible', canUsePasskey: () => true, getLink: () => ({ ownerId, payer }),
    beginLink: () => assert.fail('An inactive setup must not start linking.'),
    completeLink: () => assert.fail('An inactive setup must not complete linking.'),
  });
  await assert.rejects(onboarding.restoreAccount({ file: 'example-encrypted-file' }), { name: 'AbortError' });
});
