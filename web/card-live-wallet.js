// Browser-side Ed25519 identity, session sign-in, account linking, Laso SIWX,
// and Solana v0 x402 payment signing for the standalone Cards Worker.
import { cardAccountLinkMessage } from './card-account-link.js';
import { lasoCardSignIn, lasoCardSignInHeader } from './card-laso-signin.js';
import { createCardPaymentSigner } from './card-payment-signer.js';
import {
  deriveCardSeed,
  entropyToMnemonic,
  mnemonicToSeed,
  seedToMnemonic,
} from './card-seed-phrase.js';
import {
  buildLasoPrepaidMessage,
  decodeMessage,
  deriveAssociatedTokenAddress,
} from './card-solana-v0.js';
import { base58 } from './sol/docs.js';
import { base58Bytes, base64Bytes, isAddress, toBase64 } from './sol/plain/guard.js';
import { passIssue, passNormal } from './util.js';

const DB_NAME = 'zigs-cards-live-key';
const STORE_NAME = 'identity';
const KEY_ID = 'primary';
const BACKUP_KIND = 'zigs-cards-backup-v1';
const PBKDF2_ITERS = 600_000;
const encode = new TextEncoder();
const decode = new TextDecoder('utf-8', { fatal: true });
const KEY_CHECK = encode.encode('Zigs live card backup key check v1');
const ED25519_PKCS8_PREFIX = new Uint8Array([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06,
  0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const toBase64Url = (bytes) => toBase64(bytes)
  .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

function openDb(indexedDB) {
  if (!indexedDB) throw new Error('Browser storage is unavailable for Cards.');
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME);
    req.onerror = req.onblocked = () => reject(new Error('Could not open Cards key storage.'));
    req.onsuccess = () => resolve(req.result);
  });
}

function idbRead(db, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(new Error('Could not read Cards identity.'));
  });
}

function idbAddIfAbsent(db, key, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    let conflict = false;
    const req = tx.objectStore(STORE_NAME).add(value, key);
    req.onerror = (event) => {
      if (event.target.error?.name === 'ConstraintError') {
        event.preventDefault();
        conflict = true;
      }
    };
    tx.oncomplete = () => resolve(!conflict);
    tx.onabort = () => {
      if (conflict) resolve(false);
      else reject(new Error('Could not save Cards identity.'));
    };
  });
}

function makeIdentity(payer, privateKey, backupVerified = false, rotated = false) {
  const ownerId = `ed25519:${payer}`;
  return Object.freeze({
    ownerId,
    payer,
    backupVerified,
    rotated,
    async sign(bytes) {
      const sig = await crypto.subtle.sign('Ed25519', privateKey, bytes);
      return new Uint8Array(sig);
    },
  });
}

async function createEntropyRecord() {
  const entropy = crypto.getRandomValues(new Uint8Array(16));
  const seed = await deriveCardSeed(entropy);
  try {
    const pair = await importFromSeed(seed);
    return { ...pair, entropy, backupVerified: false };
  } finally {
    seed.fill(0);
  }
}

export async function openLiveCardIdentity({ indexedDB = globalThis.indexedDB } = {}) {
  const db = await openDb(indexedDB);
  try {
    const existing = await idbRead(db, KEY_ID);
    const hasEntropy = existing?.entropy instanceof Uint8Array && existing.entropy.length === 16;
    if (existing && isAddress(existing.payer) && existing.privateKey
      && (existing.backupVerified === true || hasEntropy)) {
      return makeIdentity(existing.payer, existing.privateKey, existing.backupVerified === true);
    }
    const record = await createEntropyRecord();
    if (existing) {
      await idbPut(db, KEY_ID, record);
      return makeIdentity(record.payer, record.privateKey, false, true);
    }
    const inserted = await idbAddIfAbsent(db, KEY_ID, record);
    if (!inserted) {
      const winner = await idbRead(db, KEY_ID);
      if (winner && isAddress(winner.payer) && winner.privateKey) {
        return makeIdentity(winner.payer, winner.privateKey, winner.backupVerified === true);
      }
      throw new Error('Could not load Cards identity after concurrent setup.');
    }
    return makeIdentity(record.payer, record.privateKey, false);
  } finally {
    db.close();
  }
}

function idbPut(db, key, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(new Error('Could not update Cards identity.'));
  });
}

async function deriveBackupKey(passphrase, salt, iterations) {
  const base = await crypto.subtle.importKey(
    'raw', encode.encode(passNormal(passphrase)), 'PBKDF2', false, ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function exportCardIdentityBackup(passphrase, confirmation, {
  indexedDB = globalThis.indexedDB,
} = {}) {
  const issue = passIssue(passphrase, confirmation);
  if (issue) throw new Error(issue);
  const db = await openDb(indexedDB);
  try {
    const rec = await idbRead(db, KEY_ID);
    if (!rec || !isAddress(rec.payer) || !rec.privateKey) {
      throw new Error('No card wallet found to back up.');
    }
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', rec.privateKey));
    let payload;
    try {
      payload = encode.encode(JSON.stringify({
        kind: BACKUP_KIND, payer: rec.payer, pkcs8: toBase64(pkcs8),
      }));
    } finally {
      pkcs8.fill(0);
    }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const aes = await deriveBackupKey(passphrase, salt, PBKDF2_ITERS);
    const box = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, payload));
    payload.fill(0);
    await idbPut(db, KEY_ID, { ...rec, backupVerified: true });
    const content = JSON.stringify({
      kind: BACKUP_KIND,
      payer: rec.payer,
      iterations: PBKDF2_ITERS,
      salt: toBase64(salt),
      iv: toBase64(iv),
      box: toBase64(box),
    }, null, 2);
    return {
      payer: rec.payer,
      filename: `zigs-card-wallet-${rec.payer.slice(0, 8)}.json`,
      content,
    };
  } finally {
    db.close();
  }
}

async function decryptBackupPayload(fileText, passphrase) {
  if (typeof fileText !== 'string' || !fileText.length || fileText.length > 16_384) {
    throw new Error('Invalid backup file.');
  }
  const env = JSON.parse(fileText);
  if (env?.kind !== BACKUP_KIND || !isAddress(env.payer)
    || !Number.isInteger(env.iterations) || env.iterations < 100_000 || env.iterations > 1_000_000) {
    throw new Error('Invalid backup file.');
  }
  const salt = base64Bytes(env.salt);
  const iv = base64Bytes(env.iv);
  const box = base64Bytes(env.box);
  if (salt?.length !== 16 || iv?.length !== 12 || !box?.length) {
    throw new Error('Invalid backup file.');
  }
  const aes = await deriveBackupKey(passphrase, salt, env.iterations);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aes, box));
  try {
    const data = JSON.parse(decode.decode(plain));
    if (data?.kind !== BACKUP_KIND || data.payer !== env.payer) {
      throw new Error('Backup payload mismatch.');
    }
    return data;
  } finally {
    plain.fill(0);
  }
}

async function importVerifiedKeypair(payer, pkcs8Base64) {
  const pkcs8 = base64Bytes(pkcs8Base64);
  if (pkcs8?.length !== 48) throw new Error('Invalid card key.');
  let privateKey;
  try {
    privateKey = await crypto.subtle.importKey('pkcs8', pkcs8, 'Ed25519', true, ['sign']);
  } finally {
    pkcs8.fill(0);
  }
  const publicKey = await crypto.subtle.importKey(
    'raw', base58Bytes(payer), 'Ed25519', true, ['verify'],
  );
  const sig = await crypto.subtle.sign('Ed25519', privateKey, KEY_CHECK);
  const ok = await crypto.subtle.verify('Ed25519', publicKey, sig, KEY_CHECK);
  if (!ok) throw new Error('Backup key verification failed.');
  return { publicKey, privateKey };
}

export async function restoreCardIdentityBackup(fileText, passphrase, {
  indexedDB = globalThis.indexedDB,
} = {}) {
  let data;
  try {
    data = await decryptBackupPayload(fileText, passphrase);
  } catch {
    throw new Error('Could not decrypt backup. Check the file and passphrase.');
  }
  const { publicKey, privateKey } = await importVerifiedKeypair(data.payer, data.pkcs8);
  const db = await openDb(indexedDB);
  try {
    await idbPut(db, KEY_ID, {
      payer: data.payer, publicKey, privateKey, backupVerified: true,
    });
    return makeIdentity(data.payer, privateKey, true);
  } finally {
    db.close();
  }
}

export async function readCardRecoveryPhrase({ indexedDB = globalThis.indexedDB } = {}) {
  const db = await openDb(indexedDB);
  try {
    const rec = await idbRead(db, KEY_ID);
    if (!rec || !isAddress(rec.payer) || !rec.privateKey) {
      throw new Error('No card wallet found to back up.');
    }
    if (rec.entropy instanceof Uint8Array && rec.entropy.length === 16) {
      const words = await entropyToMnemonic(rec.entropy);
      return { payer: rec.payer, words, phrase: words.join(' ') };
    }
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', rec.privateKey));
    const seed = pkcs8.slice(16, 48);
    pkcs8.fill(0);
    try {
      const words = await seedToMnemonic(seed);
      return { payer: rec.payer, words, phrase: words.join(' ') };
    } finally {
      seed.fill(0);
    }
  } finally {
    db.close();
  }
}

export async function confirmCardRecoveryPhrase({ indexedDB = globalThis.indexedDB } = {}) {
  const db = await openDb(indexedDB);
  try {
    const rec = await idbRead(db, KEY_ID);
    if (!rec || !isAddress(rec.payer) || !rec.privateKey) {
      throw new Error('No card wallet found.');
    }
    await idbPut(db, KEY_ID, { ...rec, backupVerified: true });
    return makeIdentity(rec.payer, rec.privateKey, true);
  } finally {
    db.close();
  }
}

async function importFromSeed(seed) {
  const pkcs8 = new Uint8Array(48);
  pkcs8.set(ED25519_PKCS8_PREFIX, 0);
  pkcs8.set(seed, 16);
  let privateKey;
  try {
    privateKey = await crypto.subtle.importKey('pkcs8', pkcs8, 'Ed25519', true, ['sign']);
  } finally {
    pkcs8.fill(0);
  }
  const jwk = await crypto.subtle.exportKey('jwk', privateKey);
  const b64 = (jwk.x || '').replaceAll('-', '+').replaceAll('_', '/');
  const rawPub = base64Bytes(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  if (rawPub?.length !== 32) throw new Error('Could not derive card public key.');
  const payer = base58(toHex(rawPub));
  const publicKey = await crypto.subtle.importKey('raw', rawPub, 'Ed25519', true, ['verify']);
  const sig = await crypto.subtle.sign('Ed25519', privateKey, KEY_CHECK);
  const ok = await crypto.subtle.verify('Ed25519', publicKey, sig, KEY_CHECK);
  if (!ok) throw new Error('Recovery phrase key verification failed.');
  return { payer, publicKey, privateKey };
}

export async function restoreCardRecoveryPhrase(phrase, {
  indexedDB = globalThis.indexedDB,
} = {}) {
  const seed = await mnemonicToSeed(phrase);
  let pair;
  try {
    pair = await importFromSeed(seed);
  } finally {
    seed.fill(0);
  }
  const db = await openDb(indexedDB);
  try {
    await idbPut(db, KEY_ID, { ...pair, backupVerified: true });
    return makeIdentity(pair.payer, pair.privateKey, true);
  } finally {
    db.close();
  }
}

export async function signInOwnerSession(identity, {
  fetchFn = globalThis.fetch,
  origin = globalThis.location.origin,
} = {}) {
  const challengeRes = await fetchFn(`${origin}/api/cards/session/challenge`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ ownerPubkey: identity.payer }),
  });
  if (!challengeRes.ok) throw new Error('Could not start Cards sign-in.');
  const challenge = await challengeRes.json();
  const sig = await identity.sign(encode.encode(challenge.message));
  const verifyRes = await fetchFn(`${origin}/api/cards/session/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({
      ownerPubkey: identity.payer,
      nonce: challenge.nonce,
      signature: toHex(sig),
    }),
  });
  if (!verifyRes.ok) throw new Error('Cards sign-in was rejected.');
  return verifyRes.json();
}

export async function linkCardAccount(identity, client) {
  const challenge = await client.beginLink(identity.payer);
  const message = cardAccountLinkMessage(challenge);
  const sig = await identity.sign(encode.encode(message));
  return client.completeLink({ nonce: challenge.nonce, signature: toBase64Url(sig) });
}

export async function connectLasoIssuer(identity, client, { now = Date.now } = {}) {
  const res = await client.beginIssuerSignIn();
  const req = lasoCardSignIn(res?.challenge ?? res, identity.payer, now());
  const sig = await identity.sign(encode.encode(req.message));
  const header = lasoCardSignInHeader(req.fields, sig);
  return client.completeIssuerSignIn(header);
}

export function createLiveCardAccounts(identity, {
  payees = [],
  feePayers = [],
  now = Date.now,
} = {}) {
  const policy = { decodeMessage, deriveAssociatedTokenAddress, payees, feePayers };
  return Object.freeze({
    async paymentSigner(ownerId, payer, { order, terms } = {}, { signal } = {}) {
      if (order?.ownerId !== ownerId || order.payer !== payer || payer !== identity.payer) {
        throw new Error('The card payment differs from this wallet.');
      }
      return createCardPaymentSigner({
        payer,
        approval: terms,
        policy,
        now,
        sign: async (bytes, check) => {
          signal?.throwIfAborted();
          check();
          return identity.sign(bytes);
        },
      });
    },
  });
}

async function fetchBlockhash(fetchFn, origin, signal) {
  const res = await fetchFn(`${origin}/api/cards/blockhash`, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
  });
  if (!res.ok) throw new Error('Could not fetch Solana blockhash.');
  const body = await res.json();
  if (!isAddress(body?.blockhash)) throw new Error('Invalid Solana blockhash.');
  return body.blockhash;
}

export function createLivePaymentBuilder({
  fetchFn = globalThis.fetch,
  origin = globalThis.location.origin,
} = {}) {
  return async function buildPaymentPayload({ signer, x402Version, requirements, signal }) {
    if (x402Version !== 2 || !signer?.address) throw new Error('Unsupported payment version.');
    const feePayer = requirements?.extra?.feePayer;
    const recentBlockhash = requirements?.extra?.recentBlockhash
      ?? await fetchBlockhash(fetchFn, origin, signal);
    const memoHex = toHex(crypto.getRandomValues(new Uint8Array(16)));
    const messageBytes = await buildLasoPrepaidMessage({
      payer: signer.address,
      payTo: requirements.payTo,
      feePayer,
      paymentUsdcAtomic: requirements.amount,
      recentBlockhash,
      memoHex,
    });
    const [sigs] = await signer.signTransactions([{
      messageBytes,
      signatures: { [signer.address]: null, [feePayer]: null },
    }]);
    const payerSig = sigs?.[signer.address];
    if (!(payerSig instanceof Uint8Array) || payerSig.length !== 64) {
      throw new Error('Missing card payment signature.');
    }
    const wire = new Uint8Array(1 + 64 + 64 + messageBytes.length);
    wire[0] = 2;
    wire.set(payerSig, 65);
    wire.set(messageBytes, 129);
    return { x402Version: 2, payload: { transaction: toBase64(wire) } };
  };
}
