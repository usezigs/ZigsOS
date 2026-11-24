import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as engine from '../pkg/zigs_engine.js';
import { createLocalCardAccounts } from '../card-account.js';
import { cardAccountLinkMessage } from '../card-account-link.js';
import { CARD_SOLANA_CHAIN, lasoCardSignIn } from '../card-laso-signin.js';
import { base58Bytes } from '../sol/plain/guard.js';
import { aesKey } from '../vault.js';

engine.initSync({ module: readFileSync(new URL('../pkg/zigs_engine_bg.wasm', import.meta.url)) });
const owner = 'example-owner', audience = 'https://wallet.example.invalid';
const passphrase = 'example long recovery passphrase';
const at = 1_800_000_000_000;
const token = (value) => Buffer.alloc(32, value).toString('base64url');

async function device(fill, overrides = {}) {
  const records = new Map(), drafts = new Map(), key = await aesKey(new Uint8Array(32).fill(fill));
  let unlocks = 0;
  const accounts = createLocalCardAccounts({ audience, now: () => at,
    store: { get: (id) => structuredClone(records.get(id)),
      add(id, value) { if (records.has(id)) throw new Error('Already enrolled.'); records.set(id, structuredClone(value)); },
      replace(id, previous, next) { assert.deepEqual(records.get(id), previous); records.set(id, structuredClone(next)); },
      retainDraftAndReplace(id, previous, next) {
        this.replace(id, previous, next);
        drafts.set(`${id}:${previous.payer}`, structuredClone(previous));
      },
      getRetainedDraft(id, payer) { return structuredClone(drafts.get(`${id}:${payer}`)); } },
    backupCrypto: { seal: engine.backupSeal, open: engine.backupOpen },
    passkey: { create: async () => ({ rec: { cred: token(fill), salt: token(fill + 1) }, key }),
      unlock: async () => { unlocks++; return key; } }, ...overrides,
  });
  return { accounts, records, get unlocks() { return unlocks; } };
}

function link(payer) {
  return { audience, payer, binding: token(3), nonce: token(4), expiresAt: at + 120_000 };
}

function lasoChallenge() {
  return { info: { domain: 'laso.finance', uri: 'https://laso.finance/auth', version: '1', nonce: 'example123',
    statement: 'Sign in to Laso Finance', resources: ['https://laso.finance/auth'],
    issuedAt: new Date(at).toISOString(), expirationTime: new Date(at + 300_000).toISOString() },
  supportedChains: [{ chainId: CARD_SOLANA_CHAIN, type: 'ed25519' }] };
}

async function verifies(payer, message, signature) {
  const verifier = await crypto.subtle.importKey('raw', base58Bytes(payer), 'Ed25519', false, ['verify']);
  return crypto.subtle.verify('Ed25519', verifier, signature, new TextEncoder().encode(message));
}

test('encrypted backup must be checked and restores the same signing address on a new device', async () => {
  const first = await device(8);
  await assert.rejects(first.accounts.create(owner), /check the server link/i);
  const { payer, backupChecked } = await first.accounts.create(owner, { linkedPayer: null });
  assert.equal(backupChecked, false);
  await assert.rejects(first.accounts.signLink(owner, link(payer)), /verify the backup/i);
  await assert.rejects(first.accounts.makeBackup(owner, 'weak', 'weak'), /at least/);
  const file = await first.accounts.makeBackup(owner, passphrase, passphrase);
  assert.equal(JSON.parse(file).kind, 'zigs-backup');
  assert.ok(!file.includes(payer));
  assert.ok(!JSON.stringify(first.records.get(owner)).includes('"key"'));
  await assert.rejects(first.accounts.verifyBackup(owner, file, 'an incorrect example passphrase'), /expected card account/);
  assert.equal((await first.accounts.verifyBackup(owner, file, passphrase)).backupChecked, true);
  const second = await device(9);
  await assert.rejects(second.accounts.create(owner, { linkedPayer: payer }), /restore the original/i);
  const { payer: differentPayer } = await second.accounts.create('different-owner', { linkedPayer: null });
  await assert.rejects(second.accounts.restore(owner, { file, passphrase, expectedPayer: differentPayer }), /expected card account/);
  assert.deepEqual(await second.accounts.restore(owner, { file, passphrase, expectedPayer: payer }), { payer, backupChecked: true });
  assert.deepEqual(await second.accounts.restore(owner, { file, passphrase, expectedPayer: payer }), { payer, backupChecked: true });
  await assert.rejects(second.accounts.restore(owner, { file, passphrase, expectedPayer: differentPayer }), /originally linked/);
  const challenge = link(payer);
  const result = await second.accounts.signLink(owner, challenge);
  assert.equal(result.nonce, challenge.nonce);
  const signature = Buffer.from(result.signature, 'base64url');
  assert.equal(await verifies(payer, cardAccountLinkMessage(challenge), signature), true);
  assert.equal(await verifies(payer, cardAccountLinkMessage({ ...challenge, binding: token(5) }), signature), false);
  await assert.rejects(second.accounts.signLink(owner, { ...challenge, audience: 'https://other.example.invalid' }), /different site/);
  await assert.rejects(second.accounts.signLink(owner, challenge, { signal: AbortSignal.abort() }));

  const auth = lasoChallenge();
  const unlocks = second.unlocks;
  await assert.rejects(second.accounts.signLaso(owner, payer, { ...auth, info: { ...auth.info, uri: 'https://other.example.invalid/auth' } }), /could not be verified/);
  assert.equal(second.unlocks, unlocks, 'invalid provider challenge never opens the vault');
  const header = JSON.parse(Buffer.from(await second.accounts.signLaso(owner, payer, auth), 'base64').toString());
  assert.equal(header.address, payer);
  assert.equal(await verifies(payer, lasoCardSignIn(auth, payer, at).message, base58Bytes(header.signature)), true);
  await assert.rejects(second.accounts.signLaso('other-owner', payer, auth), /verify the backup/i);
});

test('a competing unlinked draft stays backed up separately when the linked account is restored', async () => {
  const original = await device(20), second = await device(22);
  const { payer } = await original.accounts.create(owner, { linkedPayer: null });
  const originalBackup = await original.accounts.makeBackup(owner, passphrase, passphrase);
  const { payer: draft } = await second.accounts.create(owner, { linkedPayer: null });
  await assert.rejects(second.accounts.restore(owner, { file: originalBackup, passphrase, expectedPayer: payer }), /originally linked/);
  const restored = await second.accounts.restore(owner, { file: originalBackup, passphrase, expectedPayer: payer,
    preserveExistingDraft: true });
  assert.deepEqual(restored, { payer, backupChecked: true, retainedDraftPayer: draft });
  const retained = await second.accounts.makeRetainedDraftBackup(owner, draft, passphrase, passphrase);
  assert.equal(JSON.parse(retained).kind, 'zigs-backup');
  assert.ok(!retained.includes(draft));
  await assert.rejects(second.accounts.makeRetainedDraftBackup('another-owner', draft, passphrase, passphrase));
  assert.equal((await second.accounts.read(owner)).payer, payer);
});
