// Owner-bound service for the separate reloadable card product. The host supplies
// authenticated sessions and one encrypted transactional namespace per payer.
import { assertCardPaymentTerms, CARD_USDC_MINT, RELOADABLE_TOP_UP_PRODUCT } from '../../web/card-payment-signer.js';
import { CARD_SOLANA_CHAIN } from '../../web/card-laso-signin.js';
import { planCardFunding } from '../../web/cards-order.js';
import { base64Bytes, isAddress, isSignature, toBase64 } from '../../web/sol/plain/guard.js';
import { createCardPilotPaymentVerifier, isCardPaymentBlockhashValid } from './card-pilot-payment-proof.js';
import { readCardUsdcBalance } from './card-usdc-balance.js';
import { reserveCardPaymentDispatch } from './card-order-journal.js';

const SCOPE = 'zigs-reloadable-top-up-v1';
const REF = /^[a-z0-9:_-]{1,160}$/i;
const PAYMENT_WINDOW = 15_000;
const CLOSE = new Set(['credited', 'issuerCredit', 'cancelled']);
const UNSENT = new Set(['needsFunding', 'funded', 'paymentReview']);
const TRACKING = new Set(['paid', 'bridging', 'delivered', 'credited', 'failed']);
const DELIVERY_STEP = new Map([['acknowledged', -1], ['paid', 0], ['bridging', 1], ['delivered', 2], ['credited', 3], ['failed', 3]]);
const WITHDRAWAL_CLOSED = new Set(['cancelled', 'expired', 'failed']);
const encoder = new TextEncoder();
const ref = (value) => typeof value === 'string' && REF.test(value);
const badOrder = () => new Error('This top-up could not be verified for your card wallet.');
const staleReview = () => new Error('Review a fresh quote before approving this top-up.');
const fundsRequired = () => new Error('The card wallet needs more USDC before this payment can be approved.');

function withdrawalMatches(actual, expected) {
  return actual?.network === expected.network && actual.asset === expected.asset
    && actual.payer === expected.payer && actual.tokenAccount === expected.tokenAccount
    && actual.amountUsdcAtomic === expected.amountUsdcAtomic;
}

function visible(order) {
  if (!order) return null;
  const { id, product, state, payer, faceCents, paymentUsdcAtomic, providerFeeUsdcAtomic, funding,
    withdrawal, withdrawalConfirmed, challenge, delivery, topUpId, paymentSignature, dispatchSkipped } = order;
  return { id, product, state, payer, faceCents, paymentUsdcAtomic, providerFeeUsdcAtomic,
    funding, ...(withdrawal ? { withdrawal, withdrawalConfirmed } : {}),
    ...(challenge ? { challenge } : {}), ...(delivery ? { delivery } : {}),
    ...(topUpId ? { topUpId, paymentSignature } : {}), ...(dispatchSkipped ? { dispatchSkipped: true } : {}) };
}

export function createCardReloadableTopUps({ session, payer, ownership, storage, codec, provider, withdrawal,
  rpc, decodeMessage, encodeMessage, deriveAssociatedTokenAddress, verifyWalletSignatureStrict,
  payees, feePayers, now = Date.now } = {}) {
  const { ownerId, sessionId } = session ?? {};
  const fundingEnabled = withdrawal !== undefined;
  if (!ref(ownerId) || !ref(sessionId) || !isAddress(payer) || typeof ownership?.getLink !== 'function'
    || typeof storage?.transaction !== 'function' || typeof codec?.seal !== 'function' || typeof codec?.open !== 'function'
    || ![provider?.readIssuerStatus, provider?.quote, provider?.sendTopUp, provider?.readTopUp, rpc].every((fn) => typeof fn === 'function')
    || (fundingEnabled && ![withdrawal?.readProposal, withdrawal?.readOutcome].every((fn) => typeof fn === 'function'))
    || !Array.isArray(payees) || !payees.length || !payees.every(isAddress)
    || !Array.isArray(feePayers) || !feePayers.length || !feePayers.every(isAddress)) throw badOrder();

  const owner = Object.freeze({ ownerId, sessionId });
  const product = RELOADABLE_TOP_UP_PRODUCT;
  const allowedPayees = new Set(payees), allowedFeePayers = new Set(feePayers);
  const verifyPayment = createCardPilotPaymentVerifier({ expectedProduct: product, decodeMessage, encodeMessage,
    deriveAssociatedTokenAddress, verifyWalletSignatureStrict, payees, feePayers, now, readTerms: (order) => order.terms });
  const key = (id) => `cards:reloadable:v1:order:${id}`;
  const latestKey = 'cards:reloadable:v1:latest';
  const context = (name) => JSON.stringify([SCOPE, ownerId, payer, name]);

  async function requireOwner() {
    const link = await ownership.getLink(owner);
    if (link?.ownerId !== ownerId || link.payer !== payer) throw badOrder();
  }

  async function read(tx, name) {
    const saved = await tx.get(name);
    if (saved == null) return null;
    try {
      const value = JSON.parse(await codec.open(context(name), saved));
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw badOrder();
      return value;
    } catch {
      throw badOrder();
    }
  }

  async function write(tx, name, value) {
    const sealed = await codec.seal(context(name), JSON.stringify(value));
    if (!sealed) throw badOrder();
    await tx.put(name, sealed);
  }

  async function orderIn(tx, id) {
    if (!ref(id)) throw badOrder();
    const order = await read(tx, key(id));
    if (order && (order.id !== id || order.ownerId !== ownerId || order.payer !== payer || order.product !== product
      || !Number.isSafeInteger(order.revision))) throw badOrder();
    return order;
  }

  async function latestIn(tx) {
    const latest = await read(tx, latestKey);
    if (!latest) return null;
    const order = await orderIn(tx, latest.id);
    if (!order) throw badOrder();
    return order;
  }

  async function load(id) {
    await requireOwner();
    const order = await storage.transaction((tx) => orderIn(tx, id));
    if (!order) throw badOrder();
    return order;
  }

  async function reserve(tx, id, { kind, value, oneUse = false }) {
    if (kind === 'paymentDispatch') {
      await reserveCardPaymentDispatch(tx, { codec, ownerId, payer, product, orderId: id, dispatchId: value });
      return;
    }
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(context(JSON.stringify([kind, value]))));
    const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    const name = `cards:reloadable:v1:evidence:${hex}`;
    const previous = await read(tx, name);
    if (previous && (oneUse || previous.id !== id)) throw badOrder();
    if (!previous) await write(tx, name, { id });
  }

  async function update(previous, patch, reservations = [], beforeWrite) {
    return storage.transaction(async (tx) => {
      const current = await orderIn(tx, previous.id);
      if (!current) throw badOrder();
      if (current.revision !== previous.revision) return { order: current, changed: false };
      beforeWrite?.();
      const next = { ...current, ...patch, revision: current.revision + 1 };
      for (const entry of reservations) await reserve(tx, current.id, entry);
      await write(tx, key(current.id), next);
      return { order: next, changed: true };
    });
  }

  const balance = () => readCardUsdcBalance({ payer, rpc, deriveAssociatedTokenAddress });
  const fundingPlan = (amount, current) => ({ ...planCardFunding(amount, current.availableUsdcAtomic),
    network: CARD_SOLANA_CHAIN, asset: CARD_USDC_MINT, tokenAccount: current.account });

  function expectedWithdrawal(order) {
    const { network, asset, tokenAccount, shortfallUsdcAtomic: amountUsdcAtomic } = order.funding;
    return { network, asset, tokenAccount, amountUsdcAtomic, payer };
  }

  async function linkedIssuer() {
    const status = await provider.readIssuerStatus(owner);
    if (status?.status !== 'linked') throw new Error('Complete Laso’s reloadable card setup before topping up.');
  }

  function approvedTerms(terms) {
    assertCardPaymentTerms({ payer, terms, payees: allowedPayees, feePayers: allowedFeePayers,
      now: now(), expectedProduct: product });
  }

  async function fresh(terms) {
    if (!terms || terms.validUntil - now() <= PAYMENT_WINDOW) return false;
    return !terms.recentBlockhash || await isCardPaymentBlockhashValid(rpc, terms.recentBlockhash);
  }

  async function enough(order) {
    if (fundingPlan(order.paymentUsdcAtomic, await balance()).shortfallUsdcAtomic !== '0') throw fundsRequired();
  }

  return Object.freeze({
    async issuerStatus() {
      await requireOwner();
      return provider.readIssuerStatus(owner);
    },
    async latest() {
      await requireOwner();
      return visible(await storage.transaction(latestIn));
    },
    async get(id) { return visible(await load(id)); },

    async begin(faceCents) {
      await requireOwner();
      if (!Number.isSafeInteger(faceCents) || faceCents < 500 || faceCents > 1_000_000) {
        throw new Error('Enter a top-up from $5 to $10,000.');
      }
      const active = (prior) => {
        if (prior.faceCents !== faceCents) throw new Error('Resolve the active top-up before starting a different amount.');
        return visible(prior);
      };
      const prior = await storage.transaction(latestIn);
      if (prior && !CLOSE.has(prior.state)) return active(prior);
      await linkedIssuer();
      const paymentUsdcAtomic = String(BigInt(faceCents) * 10_000n);
      const funding = fundingPlan(paymentUsdcAtomic, await balance());
      return storage.transaction(async (tx) => {
        const existing = await latestIn(tx);
        if (existing && !CLOSE.has(existing.state)) return active(existing);
        const order = { id: crypto.randomUUID(), ownerId, payer, product, revision: 0, faceCents, paymentUsdcAtomic,
          providerFeeUsdcAtomic: '0', funding, state: funding.shortfallUsdcAtomic === '0' ? 'funded' : 'needsFunding' };
        await write(tx, key(order.id), order);
        await write(tx, latestKey, { id: order.id });
        return visible(order);
      });
    },

    async withdrawalRequest(id) {
      const order = await load(id);
      if (!fundingEnabled || order.state !== 'needsFunding') {
        throw new Error('A shielded USDC withdrawal is unavailable for this top-up.');
      }
      return Object.freeze(expectedWithdrawal(order));
    },

    async trackWithdrawal(id, proposalId) {
      if (!ref(proposalId)) throw badOrder();
      const order = await load(id);
      if (order.withdrawal?.proposalId === proposalId) return visible(order);
      if (!fundingEnabled || order.state !== 'needsFunding') throw badOrder();
      const expected = expectedWithdrawal(order);
      const match = await withdrawal.readProposal({ session: owner, orderId: id, proposalId, expected });
      if (match?.proposalId !== proposalId || match.orderId !== id || !isAddress(match.sourceOwner)
        || !withdrawalMatches(match, expected)) throw badOrder();
      const tracked = { proposalId, sourceOwner: match.sourceOwner, ...expected };
      const previousWithdrawals = order.previousWithdrawals ?? [];
      if (order.withdrawalConfirmed) {
        if (previousWithdrawals.length >= 8) throw new Error('Cancel this top-up before starting another withdrawal.');
        previousWithdrawals.push({ ...order.withdrawal, signature: order.withdrawalConfirmed });
      }
      const result = await update(order, { state: 'awaitingWithdrawal', withdrawal: tracked,
        withdrawalConfirmed: false, previousWithdrawals },
        [{ kind: 'withdrawalProposal', value: proposalId, oneUse: true }]);
      if (result.order.withdrawal?.proposalId !== proposalId) throw badOrder();
      return visible(result.order);
    },

    async checkFunding(id) {
      const order = await load(id);
      if (order.state !== 'needsFunding' && order.state !== 'awaitingWithdrawal') return visible(order);
      let confirmed = order.withdrawalConfirmed;
      let tracked = order.withdrawal;
      const reserved = [];
      if (order.state === 'awaitingWithdrawal' && !confirmed) {
        if (!fundingEnabled) return visible(order);
        const expected = tracked;
        // This wallet service verifies the canonical withdrawal or authoritative
        // evidence that the exact proposal can no longer execute.
        const receipt = await withdrawal.readOutcome({ session: owner, orderId: id, expected });
        if (!receipt) return visible(order);
        if (receipt.orderId !== id || receipt.proposalId !== expected.proposalId || receipt.sourceOwner !== expected.sourceOwner
          || !withdrawalMatches(receipt, expected)) throw badOrder();
        if (WITHDRAWAL_CLOSED.has(receipt.status)) {
          tracked = confirmed = undefined;
        } else {
          if (receipt.status !== 'finalized' || !isSignature(receipt.signature)) throw badOrder();
          confirmed = receipt.signature;
          reserved.push({ kind: 'withdrawalSettlement', value: receipt.signature });
        }
      }

      const funding = fundingPlan(order.paymentUsdcAtomic, await balance());
      const funded = funding.shortfallUsdcAtomic === '0';
      const result = await update(order, { funding,
        state: funded ? 'funded' : tracked && !confirmed ? 'awaitingWithdrawal' : 'needsFunding',
        withdrawal: tracked, withdrawalConfirmed: confirmed }, reserved);
      return visible(result.order);
    },

    async reviewPayment(id) {
      const order = await load(id);
      if (!['funded', 'paymentReview'].includes(order.state)) throw staleReview();
      await linkedIssuer();
      await enough(order);
      if (await fresh(order.terms)) return { order: visible(order), approval: order.terms };
      const terms = await provider.quote(owner, order.faceCents);
      approvedTerms(terms);
      if (terms.faceCents !== order.faceCents || terms.paymentUsdcAtomic !== order.paymentUsdcAtomic
        || !await fresh(terms)) throw staleReview();
      const challenge = { id: crypto.randomUUID(), payee: terms.payTo, feePayer: terms.feePayer,
        amountUsdcAtomic: terms.paymentUsdcAtomic, validUntil: terms.validUntil };
      const result = await update(order, { state: 'paymentReview', challenge, terms, dispatchSkipped: undefined });
      if (result.order.state !== 'paymentReview' || !await fresh(result.order.terms)) throw staleReview();
      return { order: visible(result.order), approval: result.order.terms };
    },

    async submit(id, { challengeId, envelope } = {}) {
      const order = await load(id);
      if (order.dispatchId) return visible(order);
      if (order.state !== 'paymentReview' || order.challenge.id !== challengeId) throw staleReview();
      const proof = await verifyPayment({ order, approval: order.challenge, envelope });
      await linkedIssuer();
      await enough(order);
      if (!await isCardPaymentBlockhashValid(rpc, proof.recentBlockhash)) throw staleReview();
      const claimed = await update(order, { state: 'dispatching', dispatchId: proof.dispatchId,
        transactionMessage: toBase64(proof.transactionMessage) }, [{ kind: 'paymentDispatch', value: proof.dispatchId }], () => {
        if (order.challenge.validUntil - now() <= PAYMENT_WINDOW) throw staleReview();
      });
      if (!claimed.changed) return visible(claimed.order);

      let hint;
      try { hint = await provider.sendTopUp(owner, {
        order: { id, payer, ownerId, state: claimed.order.state, faceCents: order.faceCents,
          paymentUsdcAtomic: order.paymentUsdcAtomic, providerFeeUsdcAtomic: order.providerFeeUsdcAtomic,
          challenge: order.challenge, dispatchId: claimed.order.dispatchId }, proof,
      }); }
      catch { /* The provider may have received the payment. Reconcile through issuer history. */ }
      if (hint?.status === 'notSent') {
        const current = await load(id);
        if (current.dispatchId !== proof.dispatchId || !['dispatching', 'uncertain'].includes(current.state)) {
          return visible(current);
        }
        return visible((await update(current, { state: 'funded', dispatchId: undefined, transactionMessage: undefined,
          terms: undefined, challenge: undefined, dispatchSkipped: true })).order);
      }
      const hasHint = ref(hint?.topUpId) && isSignature(hint.paymentSignature);
      const current = await update(claimed.order, hasHint
        ? { state: 'deliveryPending', delivery: 'acknowledged', topUpId: hint.topUpId, paymentSignature: hint.paymentSignature }
        : { state: 'uncertain' });
      return visible(current.order);
    },

    async reconcile(id) {
      const order = await load(id);
      if (!['dispatching', 'deliveryPending', 'uncertain'].includes(order.state)) return visible(order);
      const transactionMessage = base64Bytes(order.transactionMessage);
      if (!transactionMessage || transactionMessage[0] !== 0x80) throw badOrder();
      const result = await provider.readTopUp(owner, { ownerId, payer, faceCents: order.faceCents,
        paymentSignature: order.paymentSignature, topUpId: order.topUpId, proof: { transactionMessage } });
      if (!result) {
        if (order.state !== 'dispatching') return visible(order);
        return visible((await update(order, { state: 'uncertain' })).order);
      }
      if (!TRACKING.has(result.status) || !ref(result.topUpId) || !isSignature(result.paymentSignature)
        || result.faceCents !== order.faceCents || (order.topUpId && order.topUpId !== result.topUpId)
        || (order.paymentSignature && order.paymentSignature !== result.paymentSignature)) throw badOrder();
      if (DELIVERY_STEP.get(result.status) <= DELIVERY_STEP.get(order.delivery)) return visible(order);
      const state = result.status === 'credited' ? 'credited' : result.status === 'failed' ? 'issuerCredit' : 'deliveryPending';
      const changed = await update(order, { state, delivery: result.status, topUpId: result.topUpId,
        paymentSignature: result.paymentSignature }, [{ kind: 'paymentSettlement', value: result.paymentSignature },
        { kind: 'issuerTopUp', value: result.topUpId }]);
      return visible(changed.order);
    },

    async cancel(id) {
      const order = await load(id);
      if (order.state === 'cancelled') return visible(order);
      if (!UNSENT.has(order.state)) throw new Error('Check the existing withdrawal or payment before taking another action.');
      const next = await update(order, { state: 'cancelled', terms: undefined });
      return visible(next.order);
    },
  });
}
