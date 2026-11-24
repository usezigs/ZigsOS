import { assertCardPaymentTerms } from '../../web/card-payment-signer.js';
import { base64Bytes, isAddress, isSignature, toBase64 } from '../../web/sol/plain/guard.js';
import { aesKey } from '../../web/vault.js';

const WIRE_VERSION = 1;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = 1 + NONCE_BYTES;
const MAX_RECORD_BYTES = 32 * 1024;
const MAX_WIRE_LENGTH = Math.ceil((HEADER_BYTES + MAX_RECORD_BYTES + TAG_BYTES) / 3) * 4;
const MAX_ACTIVE_TERMS = 16;
const encode = new TextEncoder();
const decode = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const sha256 = async (bytes) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
const ref = (value) => typeof value === 'string' && /^[a-z0-9:_-]{1,160}$/i.test(value);
const dispatch = (value) => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
const cardId = (value) => typeof value === 'string' && /^[a-z0-9_-]{1,128}$/i.test(value);
const writeError = () => new Error('The card pilot record could not be protected for storage.');
const readError = () => new Error('The protected card pilot record could not be verified.');

// The same codec can serve the ownership registry, journal, and issuer credential
// stores. Each caller supplies its own stable context to bind ciphertext to its scope.
export async function createCardPilotStorageCodec(rawKey) {
  if (!(rawKey instanceof Uint8Array) || rawKey.length !== 32) throw writeError();
  const key = await aesKey(rawKey);
  function algorithm(context, iv) {
    if (typeof context !== 'string' || !context.length || context.length > 4096) throw readError();
    const additionalData = encode.encode(JSON.stringify(['zigs-card-storage', WIRE_VERSION, context]));
    return { name: 'AES-GCM', iv, additionalData, tagLength: TAG_BYTES * 8 };
  }
  return Object.freeze({
    async seal(context, plaintext) {
      try {
        if (typeof plaintext !== 'string' || plaintext.length > MAX_RECORD_BYTES) throw writeError();
        const bytes = encode.encode(plaintext);
        if (bytes.length > MAX_RECORD_BYTES || decode.decode(bytes) !== plaintext) throw writeError();
        const iv = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
        const ciphertext = new Uint8Array(await crypto.subtle.encrypt(algorithm(context, iv), key, bytes));
        const wire = new Uint8Array(HEADER_BYTES + ciphertext.length);
        wire[0] = WIRE_VERSION;
        wire.set(iv, 1);
        wire.set(ciphertext, HEADER_BYTES);
        return toBase64(wire);
      } catch {
        throw writeError();
      }
    },
    async open(context, sealed) {
      try {
        if (typeof sealed !== 'string' || sealed.length > MAX_WIRE_LENGTH || sealed.length % 4) throw readError();
        const raw = atob(sealed);
        if (btoa(raw) !== sealed || raw.length < HEADER_BYTES + TAG_BYTES
          || raw.length > HEADER_BYTES + MAX_RECORD_BYTES + TAG_BYTES || raw.charCodeAt(0) !== WIRE_VERSION) {
          throw readError();
        }
        const wire = Uint8Array.from(raw, (char) => char.charCodeAt(0));
        const iv = wire.subarray(1, HEADER_BYTES);
        const plaintext = await crypto.subtle.decrypt(algorithm(context, iv), key, wire.subarray(HEADER_BYTES));
        return decode.decode(plaintext);
      } catch {
        throw readError();
      }
    },
  });
}

function checkedTerms(terms, order, now) {
  const { faceCents, paymentUsdcAtomic, payTo, feePayer, validUntil, resourceUrl, network, asset,
    scheme, recentBlockhash, x402Version, product, providerFeeUsdcAtomic, maxTimeoutSeconds } = terms ?? {};
  const challenge = order.challenge;
  if (faceCents !== order.faceCents || providerFeeUsdcAtomic !== order.providerFeeUsdcAtomic
    || paymentUsdcAtomic !== order.paymentUsdcAtomic || paymentUsdcAtomic !== challenge.amountUsdcAtomic
    || payTo !== challenge.payee || feePayer !== challenge.feePayer || validUntil !== challenge.validUntil) {
    throw readError();
  }
  // This enforces the quote shape. The issuer allowlists remain a separate service policy.
  assertCardPaymentTerms({ payer: order.payer, terms, payees: new Set([payTo]), feePayers: new Set([feePayer]), now });
  return { faceCents, paymentUsdcAtomic, payTo, feePayer, validUntil, resourceUrl, network, asset,
    scheme, x402Version, product, providerFeeUsdcAtomic, maxTimeoutSeconds,
    ...(recentBlockhash === undefined ? {} : { recentBlockhash }) };
}

export function createCardPilotEvidence({ storage, codec, ownerId, payer, now = Date.now } = {}) {
  if (typeof storage?.transaction !== 'function' || typeof codec?.seal !== 'function'
    || typeof codec?.open !== 'function' || !ref(ownerId) || !isAddress(payer) || typeof now !== 'function') {
    throw writeError();
  }

  function scope(order, states) {
    if (order?.ownerId !== ownerId || order.payer !== payer || !ref(order.id)
      || !ref(order.challenge?.id) || !states.includes(order.state)) throw readError();
  }

  async function locate(kind, orderId, binding = []) {
    const context = JSON.stringify(['zigs-card-pilot-evidence', WIRE_VERSION, kind, ownerId, payer, orderId, ...binding]);
    return { context, key: `cards:pilot:v1:${kind}:${await sha256(encode.encode(context))}` };
  }

  async function read(tx, { context, key }) {
    const sealed = await tx.get(key);
    if (sealed == null) return null;
    try {
      const record = JSON.parse(await codec.open(context, sealed));
      if (!record || typeof record !== 'object') throw readError();
      return record;
    } catch {
      throw readError();
    }
  }

  async function write(tx, { context, key }, record) {
    const sealed = await codec.seal(context, JSON.stringify(record));
    if (!sealed) throw writeError();
    await tx.put(key, sealed);
  }

  function termEntries(record) {
    if (record === null) return [];
    if (!Array.isArray(record) || record.length > MAX_ACTIVE_TERMS || record.some((entry) =>
      !ref(entry?.challengeId) || !Number.isSafeInteger(entry.terms?.validUntil))) throw readError();
    return record;
  }

  function locateReceipt(order, states) {
    scope(order, states);
    if (!dispatch(order.dispatchId)) throw readError();
    return locate('receipt', order.id, [order.challenge.id, order.dispatchId]);
  }

  async function checkedReceipt(signature, issuerCardId, message, dispatchId) {
    if (!isSignature(signature) || !cardId(issuerCardId) || !(message instanceof Uint8Array)
      || message.length > 1103 || message[0] !== 0x80 || `sha256:${await sha256(message)}` !== dispatchId) throw readError();
    return { signature, issuerCardId, transactionMessage: toBase64(message) };
  }

  return Object.freeze({
    async saveTerms(order, terms) {
      scope(order, ['paymentReview']);
      const address = await locate('terms', order.id);
      return storage.transaction(async (tx) => {
        const entries = termEntries(await read(tx, address));
        const at = now();
        const checked = checkedTerms(terms, order, at);
        const challengeId = order.challenge.id;
        const existing = entries.find((entry) => entry.challengeId === challengeId);
        if (existing) {
          if (JSON.stringify(existing.terms) !== JSON.stringify(checked)) throw writeError();
          return;
        }
        const active = entries.filter((entry) => entry.terms.validUntil > at);
        if (active.length >= MAX_ACTIVE_TERMS) throw writeError();
        await write(tx, address, [...active, { challengeId, terms: checked }]);
      });
    },
    async readTerms(order) {
      scope(order, ['paymentReview']);
      const address = await locate('terms', order.id);
      return storage.transaction(async (tx) => {
        const entries = termEntries(await read(tx, address));
        const at = now();
        const entry = entries.find((value) => value.challengeId === order.challenge.id);
        if (!entry || entry.terms.validUntil <= at) return null;
        return Object.freeze(checkedTerms(entry.terms, order, at));
      });
    },
    async recordReceipt({ signature, issuerCardId, order, proof } = {}) {
      const address = await locateReceipt(order, ['dispatching']);
      if (proof?.payer !== payer || proof.dispatchId !== order.dispatchId || proof.challengeId !== order.challenge.id
        || !(proof.transactionMessage instanceof Uint8Array) || proof.transactionMessage.length > 1103) {
        throw readError();
      }
      const message = Uint8Array.from(proof.transactionMessage);
      const record = await checkedReceipt(signature, issuerCardId, message, order.dispatchId);
      return storage.transaction(async (tx) => {
        const saved = await read(tx, address);
        if (saved !== null) {
          if (JSON.stringify(saved) !== JSON.stringify(record)) throw writeError();
          return;
        }
        await write(tx, address, record);
      });
    },
    async readReceipt(order) {
      const address = await locateReceipt(order, ['dispatching', 'uncertain', 'issuing', 'ready']);
      return storage.transaction(async (tx) => {
        const record = await read(tx, address);
        if (record === null) return null;
        const { signature, issuerCardId } = record;
        const transactionMessage = base64Bytes(record.transactionMessage);
        await checkedReceipt(signature, issuerCardId, transactionMessage, order.dispatchId);
        return Object.freeze({ signature, issuerCardId, transactionMessage });
      });
    },
  });
}
