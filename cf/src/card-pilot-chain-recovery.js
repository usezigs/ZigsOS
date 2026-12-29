// This observation establishes a debit only. It cannot advance an order, expose
// an issuer card, or release the journal's original dispatch claim.
import { base64Bytes, GENESIS, isAddress, isSignature } from '../../web/sol/plain/guard.js';
import { finalizedCardPaymentMessage } from './card-pilot-payment-proof.js';

const HISTORY_LIMIT = 20;
const READ_BUDGET_MS = 6_000;
const CHAIN_CLOCK_ALLOWANCE_SECONDS = 60;
const FINALIZED = { commitment: 'finalized' };
const TRANSACTION = { ...FINALIZED, encoding: 'base64', maxSupportedTransactionVersion: 0 };

function validHistoryEntry(row) {
  const error = row?.err;
  const validError = error === null || (typeof error === 'string' && error.length > 0)
    || (!!error && typeof error === 'object' && !Array.isArray(error) && Object.keys(error).length === 1);
  return isSignature(row?.signature) && Number.isSafeInteger(row.slot) && row.slot > 0
    && row.confirmationStatus === 'finalized' && validError
    && (row.blockTime === null || (Number.isSafeInteger(row.blockTime) && row.blockTime > 0));
}

async function messageDigest(message) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', message));
  return `sha256:${Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')}`;
}

export function createCardChainRecovery({ rpc }) {
  return async function readChainPayment({ payer, dispatchId, orderStartedAt }) {
    if (!isAddress(payer) || typeof dispatchId !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(dispatchId)
      || !Number.isSafeInteger(orderStartedAt) || orderStartedAt <= 0) return null;

    const deadline = AbortSignal.timeout(READ_BUDGET_MS);
    const expired = new Promise((_, reject) => {
      deadline.addEventListener('abort', () => reject(deadline.reason), { once: true });
    });
    function read(method, args) {
      deadline.throwIfAborted();
      return Promise.race([Promise.resolve().then(() => rpc(method, args)), expired]);
    }

    try {
      if (await read('getGenesisHash', []) !== GENESIS.mainnet) return null;
      const history = await read('getSignaturesForAddress', [payer, { ...FINALIZED, limit: HISTORY_LIMIT }]);
      if (!Array.isArray(history) || history.length > HISTORY_LIMIT
        || history.some((row, index) => !validHistoryEntry(row) || (index > 0 && row.slot > history[index - 1].slot))
        || new Set(history.map(row => row.signature)).size !== history.length) return null;

      // Timestamps only bound the amount of history to inspect. An overflowing
      // page without an older boundary is incomplete even if a match is visible.
      const windowStart = Math.floor(orderStartedAt / 1000) - CHAIN_CLOCK_ALLOWANCE_SECONDS;
      const older = row => row.blockTime !== null && row.blockTime < windowStart;
      if (history.length === HISTORY_LIMIT && !older(history.at(-1))) return null;

      let matched = null;
      for (const row of history) {
        if (row.err !== null || older(row)) continue;
        const result = await read('getTransaction', [row.signature, { ...TRANSACTION }]);
        if (result?.slot !== row.slot || result.meta?.err !== null
          || !Array.isArray(result.transaction) || result.transaction.length !== 2
          || result.transaction[1] !== 'base64') return null;
        const wire = base64Bytes(result.transaction[0]);
        if (!wire || wire[0] < 1 || wire.length <= 1 + 64 * wire[0] || wire.length > 1232) return null;
        if (result.version === 'legacy') {
          if (wire[1 + 64 * wire[0]] !== wire[0]) return null;
          continue;
        }
        if (result.version !== 0 || wire[1 + 64 * wire[0]] !== 0x80) return null;
        if (wire[0] !== 2) continue;
        const message = finalizedCardPaymentMessage(result, row.signature);
        if (!message) return null;
        if (await messageDigest(message) !== dispatchId) continue;
        if (matched) return null;
        matched = { signature: row.signature, slot: row.slot };
      }
      return matched;
    } catch {
      return null;
    }
  };
}
