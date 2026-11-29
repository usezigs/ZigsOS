// Browser-side Ed25519 identity, session sign-in, account linking, Laso SIWX,
// and Solana v0 x402 payment signing for the standalone Cards Worker.
import { cardAccountLinkMessage } from './card-account-link.js';
import { lasoCardSignIn, lasoCardSignInHeader } from './card-laso-signin.js';
import { createCardPaymentSigner } from './card-payment-signer.js';
import {
  buildLasoPrepaidMessage,
  decodeMessage,
  deriveAssociatedTokenAddress,
} from './card-solana-v0.js';
import { base58 } from './sol/docs.js';
import { isAddress, toBase64 } from './sol/plain/guard.js';

const DB_NAME = 'zigs-cards-live-key';
const STORE_NAME = 'identity';
const KEY_ID = 'primary';
const encode = new TextEncoder();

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

function makeIdentity(payer, privateKey, backupVerified = false) {
  const ownerId = `ed25519:${payer}`;
  return Object.freeze({
    ownerId,
    payer,
    backupVerified,
    async sign(bytes) {
      const sig = await crypto.subtle.sign('Ed25519', privateKey, bytes);
      return new Uint8Array(sig);
    },
  });
}

export async function openLiveCardIdentity({ indexedDB = globalThis.indexedDB } = {}) {
  const db = await openDb(indexedDB);
  try {
    const existing = await idbRead(db, KEY_ID);
    if (existing && isAddress(existing.payer) && existing.privateKey) {
      return makeIdentity(existing.payer, existing.privateKey, existing.backupVerified === true);
    }
    const pair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
    const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const payer = base58(toHex(rawPub));
    const record = {
      payer,
      publicKey: pair.publicKey,
      privateKey: pair.privateKey,
      backupVerified: false,
    };
    const inserted = await idbAddIfAbsent(db, KEY_ID, record);
    if (!inserted) {
      const winner = await idbRead(db, KEY_ID);
      if (winner && isAddress(winner.payer) && winner.privateKey) {
        return makeIdentity(winner.payer, winner.privateKey, winner.backupVerified === true);
      }
      throw new Error('Could not load Cards identity after concurrent setup.');
    }
    return makeIdentity(payer, pair.privateKey, false);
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
