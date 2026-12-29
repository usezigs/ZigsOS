import { base58 } from './sol/docs.js';
import { base58Bytes, base64Bytes, isAddress, toBase64 } from './sol/plain/guard.js';
import { createPasskey, open, seal, unlockKey } from './vault.js';
import { passIssue, passNormal } from './util.js';
import { cardAccountLinkMessage } from './card-account-link.js';
import { lasoCardSignIn, lasoCardSignInHeader } from './card-laso-signin.js';
import { createCardPaymentSigner, RELOADABLE_TOP_UP_PRODUCT } from './card-payment-signer.js';

const KIND = 'zigs-solana-card-account-v1';
const text = new TextEncoder();
const keyCheck = text.encode('Zigs card account backup key check v1');
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const signatureUrl = (bytes) => toBase64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const ownerValid = (id) => typeof id === 'string' && /^[a-zA-Z0-9:_-]{1,128}$/.test(id);
const badAccount = () => new Error('The saved card account could not be verified. Restore it from the encrypted backup.');

async function importCardKey({ kind, payer, key } = {}) {
  if (kind !== KIND || !isAddress(payer)) throw badAccount();
  const bytes = base64Bytes(key);
  if (bytes?.length !== 48) throw badAccount();
  let signer;
  try {
    signer = await crypto.subtle.importKey('pkcs8', bytes, 'Ed25519', false, ['sign']);
  } finally { bytes.fill(0); }
  const verifier = await crypto.subtle.importKey('raw', base58Bytes(payer), 'Ed25519', false, ['verify']);
  const signature = await crypto.subtle.sign('Ed25519', signer, keyCheck);
  if (!await crypto.subtle.verify('Ed25519', verifier, signature, keyCheck)) throw badAccount();
  return signer;
}

async function newCardSecret() {
  const pair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const payer = base58(hex(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))));
  const bytes = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  try { return { kind: KIND, payer, key: toBase64(bytes) }; }
  finally { bytes.fill(0); }
}

// Backups use the existing Zigs backupSeal/backupOpen engine. Its adapter, the
// provisioned owner, and the trusted SDK policy come from the invoking Cards service.
export function createLocalCardAccounts({ store, backupCrypto, audience, paymentPolicy, reloadableTopUpPolicy,
  passkey = { create: createPasskey, unlock: unlockKey }, now = Date.now } = {}) {
  if (typeof store?.get !== 'function' || typeof store?.add !== 'function' || typeof store?.replace !== 'function'
    || typeof backupCrypto?.seal !== 'function' || typeof backupCrypto?.open !== 'function') {
    throw new Error('Card account recovery storage is unavailable.');
  }

  async function read(ownerId) {
    if (!ownerValid(ownerId)) throw new Error('Sign in to your Cards account.');
    const record = await store.get(ownerId);
    if (record && (record.kind !== KIND || !isAddress(record.payer) || typeof record.backupChecked !== 'boolean'
      || ![1, 2].includes(record.vault?.v)
      || !['cred', 'salt', 'iv', 'box'].every((key) => typeof record.vault[key] === 'string'))) {
      throw badAccount();
    }
    return record;
  }

  async function protect(ownerId, secret, backupChecked, protection) {
    await importCardKey(secret);
    const vault = await seal(protection.key, protection.rec, { ...secret, ownerId, backupChecked });
    return { kind: KIND, payer: secret.payer, backupChecked, vault };
  }

  async function unseal(ownerId, record) {
    const aes = await passkey.unlock(record.vault);
    const secret = await open(aes, record.vault).catch(() => { throw badAccount(); });
    if (secret.ownerId !== ownerId || secret.payer !== record.payer || secret.backupChecked !== record.backupChecked) {
      throw badAccount();
    }
    return { aes, secret, signer: await importCardKey(secret) };
  }

  const summary = (record) => record ? { payer: record.payer, backupChecked: record.backupChecked } : null;
  async function assertUnchanged(ownerId, old) {
    const current = await read(ownerId);
    if (!current || current.vault.box !== old.vault.box || current.vault.iv !== old.vault.iv
      || current.payer !== old.payer || current.backupChecked !== old.backupChecked) throw badAccount();
  }

  async function fromBackup(file, passphrase, expectedPayer) {
    try {
      if (typeof file !== 'string' || !file.length || file.length > 16_384
        || JSON.parse(file)?.kind !== 'zigs-backup' || typeof passphrase !== 'string' || passphrase.length > 1024) throw badAccount();
      const secret = JSON.parse(await backupCrypto.open(passNormal(passphrase), file));
      if (secret?.payer !== expectedPayer) throw badAccount();
      await importCardKey(secret);
      return { kind: KIND, payer: secret.payer, key: secret.key };
    } catch { throw new Error('This encrypted backup could not restore the expected card account. Check the file and passphrase.'); }
  }

  async function backedAccount(ownerId, payer) {
    const record = await read(ownerId);
    if (!record?.backupChecked || record.payer !== payer) throw new Error('Verify the backup for this card account first.');
    return record;
  }

  async function sign(ownerId, record, bytes, check, signal) {
    signal?.throwIfAborted();
    const { signer } = await unseal(ownerId, record);
    await assertUnchanged(ownerId, record);
    check();
    signal?.throwIfAborted();
    const signed = await crypto.subtle.sign('Ed25519', signer, bytes);
    signal?.throwIfAborted();
    return new Uint8Array(signed);
  }

  async function makeEncryptedBackup(ownerId, record, passphrase, confirmation) {
    if (typeof passphrase !== 'string' || passphrase.length > 1024 || typeof confirmation !== 'string'
      || confirmation.length > 1024) throw new Error('Enter a valid backup passphrase.');
    const issue = passIssue(passphrase, confirmation);
    if (issue) throw new Error(issue);
    if (!record) throw badAccount();
    const { secret } = await unseal(ownerId, record);
    const file = await backupCrypto.seal(passNormal(passphrase), JSON.stringify({ kind: KIND, payer: secret.payer, key: secret.key }));
    await fromBackup(file, passphrase, record.payer);
    return file;
  }

  async function reviewedPaymentSigner(ownerId, payer, { order, terms } = {}, { signal } = {}, policy, expectedProduct) {
    const { challenge } = order ?? {};
    if (order?.state !== 'paymentReview' || order.ownerId !== ownerId || order.payer !== payer || !challenge
      || (expectedProduct && order.product !== expectedProduct)
      || !terms || order.faceCents !== terms.faceCents || order.paymentUsdcAtomic !== terms.paymentUsdcAtomic
      || challenge.payee !== terms.payTo || challenge.feePayer !== terms.feePayer
      || challenge.amountUsdcAtomic !== terms.paymentUsdcAtomic || challenge.validUntil !== terms.validUntil) {
      throw new Error('The card payment differs from the wallet’s current order review.');
    }
    const approval = Object.freeze({ ...terms });
    const record = await backedAccount(ownerId, payer);
    return createCardPaymentSigner({ payer, approval, policy, now, expectedProduct,
      sign: (bytes, check) => sign(ownerId, record, bytes, check, signal) });
  }

  return Object.freeze({
    async read(ownerId) { return summary(await read(ownerId)); },
    async create(ownerId, { linkedPayer } = {}) {
      if (linkedPayer !== null) throw new Error('Check the server link first. Restore the original card account if one is linked.');
      if (await read(ownerId)) throw new Error('This device already has a card account for this owner.');
      const protection = await passkey.create();
      const record = await protect(ownerId, await newCardSecret(), false, protection);
      await store.add(ownerId, record);
      return summary(record);
    },
    async makeBackup(ownerId, passphrase, confirmation) {
      const record = await read(ownerId);
      const file = await makeEncryptedBackup(ownerId, record, passphrase, confirmation);
      await assertUnchanged(ownerId, record);
      return file;
    },
    async makeRetainedDraftBackup(ownerId, payer, passphrase, confirmation) {
      if (!ownerValid(ownerId) || !isAddress(payer) || typeof store.getRetainedDraft !== 'function') throw badAccount();
      const record = await store.getRetainedDraft(ownerId, payer);
      if (record?.payer !== payer || record.kind !== KIND) throw badAccount();
      return makeEncryptedBackup(ownerId, record, passphrase, confirmation);
    },
    async verifyBackup(ownerId, file, passphrase) {
      const record = await read(ownerId);
      if (!record) throw badAccount();
      const backed = await fromBackup(file, passphrase, record.payer);
      const { aes, secret } = await unseal(ownerId, record);
      if (backed.key !== secret.key) throw badAccount();
      const next = await protect(ownerId, secret, true, { key: aes, rec: record.vault });
      await store.replace(ownerId, record, next);
      return summary(next);
    },
    async restore(ownerId, { file, passphrase, expectedPayer, preserveExistingDraft = false }) {
      const previous = await read(ownerId);
      const keepDraft = previous && previous.payer !== expectedPayer;
      if (!isAddress(expectedPayer) || (keepDraft && (preserveExistingDraft !== true
        || typeof store.retainDraftAndReplace !== 'function'))) {
        throw new Error('The backup must restore the originally linked card account.');
      }
      const secret = await fromBackup(file, passphrase, expectedPayer);
      const record = await protect(ownerId, secret, true, await passkey.create());
      if (keepDraft) await store.retainDraftAndReplace(ownerId, previous, record);
      else if (previous) await store.replace(ownerId, previous, record);
      else await store.add(ownerId, record);
      return { ...summary(record), ...(keepDraft ? { retainedDraftPayer: previous.payer } : {}) };
    },
    async signLink(ownerId, challenge, { signal } = {}) {
      const message = cardAccountLinkMessage(challenge);
      const { audience: requestAudience, payer, expiresAt, nonce } = challenge;
      const check = () => {
        const at = now();
        if (requestAudience !== audience || expiresAt <= at || expiresAt - at > 300_000) {
          throw new Error('The card account link expired or belongs to a different site.');
        }
      };
      check();
      const record = await backedAccount(ownerId, payer);
      return { nonce, signature: signatureUrl(await sign(ownerId, record, text.encode(message), check, signal)) };
    },
    async signLaso(ownerId, payer, challenge, { signal } = {}) {
      const requested = lasoCardSignIn(challenge, payer, now());
      const record = await backedAccount(ownerId, payer);
      const check = () => { if (requested.expires <= now()) throw new Error('The Laso sign-in request expired.'); };
      const signature = await sign(ownerId, record, text.encode(requested.message), check, signal);
      return lasoCardSignInHeader(requested.fields, signature);
    },
    paymentSigner(ownerId, payer, review, options) {
      return reviewedPaymentSigner(ownerId, payer, review, options, paymentPolicy);
    },
    reloadableTopUpSigner(ownerId, payer, review, options) {
      return reviewedPaymentSigner(ownerId, payer, review, options, reloadableTopUpPolicy, RELOADABLE_TOP_UP_PRODUCT);
    },
  });
}
