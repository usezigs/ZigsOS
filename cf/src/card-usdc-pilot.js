// Composition for an authenticated pilot host. The wallet Worker does not mount
// this service until its owner identity, issuer approval and funded checks exist.
import { CARD_LIMITS, planCardFunding } from '../../web/cards-order.js';
import { isAddress } from '../../web/sol/plain/guard.js';
import { createCardAccountOwnership } from './card-account-ownership.js';
import { createLasoCardAuth } from './card-laso-auth.js';
import { createCardLasoCredentials } from './card-laso-credentials.js';
import { createLasoCardPurchase } from './card-laso-purchase.js';
import { createLasoCardStatusReader, LasoCardStatusError } from './card-laso-status.js';
import { CardOrderApprovalExpiredError, createCardOrderJournal } from './card-order-journal.js';
import { createReloadableStagingOperations } from './card-reloadable-staging.js';
import { createCardPaymentProgress } from './card-payment-progress.js';
import { CardPilotHttpError, createCardPilotHttp } from './card-pilot-http.js';
import { createCardFinalityVerifier, createCardPilotPaymentVerifier, isCardPaymentBlockhashValid } from './card-pilot-payment-proof.js';
import { createCardPilotEvidence } from './card-pilot-storage.js';
import { readCardUsdcBalance } from './card-usdc-balance.js';
import { getLasoCardPricing, getLasoUnsignedCardQuote } from './laso-card-quotes.js';

const ORDER_LIFETIME_MS = 10 * 60 * 1000;
const MIN_REVIEW_WINDOW_MS = 15_000;
const MIN_DISPATCH_WINDOW_MS = 10_000;
const fail = (code) => new CardPilotHttpError(code);
const direct = (order) => order?.fundingQuoteId === null && order.minimumOutUsdcAtomic === '0'
  && order.sourceLamports === '0' && order.networkFeeLamports === '0';
const inLimits = (faceCents, { minCents, maxCents } = CARD_LIMITS) =>
  Number.isSafeInteger(faceCents) && faceCents >= minCents && faceCents <= maxCents;

export function createCardUsdcPilot({ enabled, origin, authenticate, checkEligibility, ownerStorage, payerStorage,
  codec, verifyWalletSignatureStrict, decodeMessage, encodeMessage, deriveAssociatedTokenAddress,
  payees, feePayers, rpc, readChainPayment, reloadableStage, fetchFn = fetch, now = Date.now } = {}) {
  if (enabled !== true) return createCardPilotHttp({ enabled: false });
  if (![authenticate, checkEligibility, payerStorage, rpc, verifyWalletSignatureStrict, decodeMessage,
    encodeMessage, deriveAssociatedTokenAddress, fetchFn, now].every((call) => typeof call === 'function')
    || !Array.isArray(payees) || !payees.length || !payees.every(isAddress)
    || !Array.isArray(feePayers) || !feePayers.length || !feePayers.every(isAddress)) {
    throw new Error('The Cards pilot needs verified owner, issuer and Solana services.');
  }

  const payToAllowlist = Object.freeze([...payees]), feePayerAllowlist = Object.freeze([...feePayers]);
  const ownership = createCardAccountOwnership({
    storage: ownerStorage, codec, audience: origin, now, verifyWalletSignatureStrict,
  });
  const credentials = createCardLasoCredentials({ storage: ownerStorage, codec, ownership, now });
  const issuerAuth = createLasoCardAuth({
    ownership, credentials, storage: ownerStorage, codec, verifyWalletSignatureStrict, fetchFn, now,
  });
  const readSpendableBalance = (payer) => readCardUsdcBalance({ payer, rpc, deriveAssociatedTokenAddress });
  const verifyFinalizedPayment = createCardFinalityVerifier({ rpc });

  async function freshReview(terms) {
    return terms && terms.validUntil > now() + MIN_REVIEW_WINDOW_MS
      && (!terms.recentBlockhash || await isCardPaymentBlockhashValid(rpc, terms.recentBlockhash));
  }

  async function wallet(session, link) {
    const binding = link ?? await ownership.getLink(session);
    if (!binding) throw fail('link_required');
    const { ownerId, payer } = binding;
    const storage = await payerStorage({ ownerId, payer });
    const orders = createCardOrderJournal({ storage, codec, ownerId, payer, now,
      minApprovalRemainingMs: MIN_DISPATCH_WINDOW_MS });
    const evidence = createCardPilotEvidence({ storage, codec, ownerId, payer, now });
    return { ownerId, payer, orders, evidence };
  }

  async function findOrder(orders, orderId) {
    const order = await orders.get(orderId);
    return direct(order) ? order : null;
  }

  async function issuerConnected(session, payer) {
    const current = await credentials.readForService(session, payer);
    return current?.expiresAt > now();
  }

  const statusReader = createLasoCardStatusReader({
    ownership, credentials, fetchFn, now,
    async resolveCard({ ownerId, payer, orderId }) {
      const storage = await payerStorage({ ownerId, payer });
      const orders = createCardOrderJournal({ storage, codec, ownerId, payer, now });
      if (!await findOrder(orders, orderId)) return null;
      return orders.resolveCard({ ownerId, payer, orderId });
    },
  });

  async function readIssuerCard(session, orderId) {
    try { return await statusReader.read(session, orderId); }
    catch (error) {
      if (error instanceof LasoCardStatusError && error.code === 'authentication') throw fail('issuer_connection_required');
      throw error;
    }
  }

  function progress({ orders, evidence }, paymentUsdcAtomic) {
    const verify = createCardPilotPaymentVerifier({
      readTerms: evidence.readTerms, decodeMessage, encodeMessage, deriveAssociatedTokenAddress,
      verifyWalletSignatureStrict, payees: payToAllowlist, feePayers: feePayerAllowlist, now,
    });
    const purchase = createLasoCardPurchase({ recordReceipt: evidence.recordReceipt,
      verifyFinalizedPayment, fetchFn, now });
    return createCardPaymentProgress({
      orders, sendPayment: purchase.sendPayment,
      async readSpendableBalance(payer) {
        const balance = await readCardUsdcBalance({ payer, rpc, deriveAssociatedTokenAddress });
        if (paymentUsdcAtomic && planCardFunding(paymentUsdcAtomic, balance.availableUsdcAtomic).shortfallUsdcAtomic !== '0') {
          throw fail('insufficient_usdc');
        }
        return balance;
      },
      async verifyPayment(input) {
        let proof;
        try { proof = await verify(input); }
        catch { throw fail('review_required'); }
        if (!await isCardPaymentBlockhashValid(rpc, proof.recentBlockhash)) throw fail('review_required');
        return proof;
      },
      async readOutcome(order) {
        const receipt = await evidence.readReceipt(order);
        if (!receipt || !await verifyFinalizedPayment({ signature: receipt.signature, proof: receipt })) {
          return { status: 'unknown' };
        }
        return { status: 'settled', dispatchId: order.dispatchId, challengeId: order.challenge.id,
          payee: order.challenge.payee, amountUsdcAtomic: order.paymentUsdcAtomic,
          settlementRef: receipt.signature, issuerCardId: receipt.issuerCardId };
      },
    });
  }

  const reloadable = origin === 'https://staging.zigs.app' && typeof reloadableStage?.fetchFn === 'function'
    ? createReloadableStagingOperations({ ownership, credentials, payerStorage, codec, verifyFinalizedPayment,
      payees: payToAllowlist, feePayers: feePayerAllowlist, rpc, decodeMessage, encodeMessage,
      deriveAssociatedTokenAddress, verifyWalletSignatureStrict, fetchFn: reloadableStage.fetchFn,
      mockFetch: reloadableStage.mockFetch, fail, now })
    : {};
  return createCardPilotHttp({ enabled, origin, authenticate, checkEligibility, operations: {
    ...reloadable,
    async bootstrap({ session }) {
      const link = await ownership.getLink(session);
      if (!link) return { payer: null, issuerConnected: false };
      const { payer, orders } = await wallet(session, link);
      const order = await orders.latest();
      return { payer, issuerConnected: await issuerConnected(session, payer),
        ...(direct(order) && order.state !== 'cancelled' ? { order } : {}) };
    },
    async beginLink({ session, payer }) { return ownership.beginLink(session, payer); },
    async finishLink({ session, nonce, signature }) { return ownership.completeLink(session, { nonce, signature }); },
    async beginIssuer({ session }) { return issuerAuth.begin(session); },
    async finishIssuer({ session, header }) {
      const result = await issuerAuth.exchange(session, header);
      return { issuerConnected: true, expiresAt: result.expiresAt };
    },
    async quoteOrder({ session, faceCents }) {
      if (!inLimits(faceCents)) throw fail('invalid_request');
      const { ownerId, payer, orders } = await wallet(session);
      const resolveActive = (active) => {
        if (!direct(active) || active.faceCents !== faceCents) throw fail('order_locked');
        return { order: active };
      };
      const active = await orders.active();
      if (active) return resolveActive(active);

      const paymentUsdcAtomic = String(BigInt(faceCents) * 10_000n);
      const balance = await readSpendableBalance(payer);
      const funding = planCardFunding(paymentUsdcAtomic, balance.availableUsdcAtomic);
      if (funding.shortfallUsdcAtomic !== '0') return {
        state: 'needsUsdc', paymentUsdcAtomic, ...funding,
        receive: { payer, tokenAccount: balance.account, accountInitialized: balance.initialized },
      };

      const pricing = await getLasoCardPricing({ fetchFn });
      if (!inLimits(faceCents, pricing)) throw fail('invalid_request');
      try {
        const order = await orders.create({
          id: crypto.randomUUID(), ownerId, payer, faceCents, fundingQuoteId: null,
          providerFeeUsdcAtomic: pricing.providerFeeUsdcAtomic, paymentUsdcAtomic, sourceLamports: '0',
          networkFeeLamports: '0', openingUsdcAtomic: funding.availableUsdcAtomic, minimumOutUsdcAtomic: '0',
          validUntil: now() + ORDER_LIFETIME_MS,
        }, balance);
        return { order };
      } catch (error) {
        const concurrent = await orders.active();
        if (concurrent) return resolveActive(concurrent);
        throw error;
      }
    },
    async readOrder({ session, orderId }) {
      const { orders } = await wallet(session);
      const order = await findOrder(orders, orderId);
      return order && { order };
    },
    async reviewOrder({ session, orderId }) {
      const { payer, orders, evidence } = await wallet(session);
      const order = await findOrder(orders, orderId);
      if (!order) return null;
      if (!['funded', 'paymentReview'].includes(order.state)) throw fail('order_locked');
      if (!await issuerConnected(session, payer)) throw fail('issuer_connection_required');
      const balance = await readSpendableBalance(payer);
      if (planCardFunding(order.paymentUsdcAtomic, balance.availableUsdcAtomic).shortfallUsdcAtomic !== '0') {
        throw fail('insufficient_usdc');
      }
      if (order.challenge?.validUntil > now() + MIN_REVIEW_WINDOW_MS) {
        const prior = await evidence.readTerms(order);
        if (await freshReview(prior)) return { order, approval: prior };
      }
      const pricing = await getLasoCardPricing({ fetchFn });
      const terms = await getLasoUnsignedCardQuote(order.faceCents, {
        pricing, payToAllowlist, feePayerAllowlist, fetchFn, now,
      });
      if (!await freshReview(terms)) throw fail('temporarily_unavailable');
      const challenge = { id: crypto.randomUUID(), payee: terms.payTo, feePayer: terms.feePayer,
        amountUsdcAtomic: terms.paymentUsdcAtomic, validUntil: terms.validUntil };
      await evidence.saveTerms({ ...order, state: 'paymentReview', challenge }, terms);

      try {
        const updated = await orders.advance(orderId, { challenge, availableUsdcAtomic: balance.availableUsdcAtomic,
          type: order.state === 'funded' ? 'preparePayment' : 'refreshPayment', expectedChallengeId: order.challenge?.id });
        return { order: updated, approval: terms };
      } catch (error) {
        const current = await findOrder(orders, orderId);
        if (current?.state !== 'paymentReview') throw fail('order_locked');
        const approval = await evidence.readTerms(current);
        if (await freshReview(approval)) return { order: current, approval };
        throw error;
      }
    },
    async submitOrder({ session, orderId, challengeId, envelope }) {
      const scope = await wallet(session);
      const { orders, payer } = scope;
      const order = await findOrder(orders, orderId);
      if (!order) return null;
      if (order.dispatchId) return { order: await orders.recoverInterrupted(orderId) };
      if (order.state !== 'paymentReview' || order.challenge.id !== challengeId) throw fail('review_required');
      if (!await issuerConnected(session, payer)) throw fail('issuer_connection_required');
      try {
        return { order: await progress(scope, order.paymentUsdcAtomic).submit(orderId, { approval: order.challenge, envelope }) };
      } catch (error) {
        if (error instanceof CardOrderApprovalExpiredError) throw fail('review_required');
        throw error;
      }
    },
    async reconcileOrder({ session, orderId }) {
      const scope = await wallet(session);
      const { orders } = scope;
      if (!await findOrder(orders, orderId)) return null;
      const order = await progress(scope).checkStatus(orderId);
      if (readChainPayment && order.state === 'uncertain' && order.dispatchId
        && !order.settlementRef && !order.issuerCardId && !order.creditRef) {
        if (await scope.evidence.readReceipt(order)) return { order };
        const chainPayment = await readChainPayment({ payer: order.payer, dispatchId: order.dispatchId,
          orderStartedAt: order.validUntil - ORDER_LIFETIME_MS });
        const current = await findOrder(orders, orderId);
        if (!current) return null;
        if (chainPayment && current.state === 'uncertain' && current.dispatchId === order.dispatchId) {
          return { order: current, chainPayment };
        }
        return { order: current };
      }
      if (order.state !== 'issuing' || !order.issuerCardId) return { order };
      const card = await readIssuerCard(session, orderId);
      if (card.status !== 'ready') return { order };
      try {
        return { order: await orders.advance(orderId, { type: 'cardReady', settlementRef: order.settlementRef, card }) };
      } catch (error) {
        const current = await findOrder(orders, orderId);
        if (current?.state === 'ready' && current.settlementRef === order.settlementRef) return { order: current };
        throw error;
      }
    },
    async cancelOrder({ session, orderId }) {
      const { orders } = await wallet(session);
      const order = await findOrder(orders, orderId);
      if (!order) return null;
      if (order.state === 'cancelled') return { order };
      if (!['funded', 'paymentReview'].includes(order.state)) throw fail('order_locked');
      try { return { order: await orders.advance(orderId, { type: 'cancel' }) }; }
      catch {
        const current = await findOrder(orders, orderId);
        if (current?.state === 'cancelled') return { order: current };
        throw fail('order_locked');
      }
    },
    async listCards({ session, orderId }) {
      const { orders } = await wallet(session);
      return orders.listReady(orderId);
    },
    async readCard({ session, orderId }) {
      const { orders } = await wallet(session);
      const order = await findOrder(orders, orderId);
      if (!order?.issuerCardId || !['issuing', 'ready'].includes(order.state)) return null;
      return readIssuerCard(session, orderId);
    },
  } });
}
