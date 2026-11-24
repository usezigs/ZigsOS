// Coordinate an approved payment with the owner-scoped order journal. The service
// injects the reviewed verifier, transport, and read-only reconciliation sources.
// A timeout or interrupted request can trigger reads, never another submission.
import { planCardFunding } from '../../web/cards-order.js';

export function createCardPaymentProgress({ orders, readSpendableBalance, verifyPayment, sendPayment, readOutcome } = {}) {
  if (!orders || ![readSpendableBalance, verifyPayment, sendPayment, readOutcome].every((call) => typeof call === 'function')) {
    throw new Error('Card payment progress needs verified payment services.');
  }

  async function record(order, outcome) {
    if (outcome?.status !== 'settled' && outcome?.status !== 'credit') return orders.recoverInterrupted(order.id);
    const evidence = { dispatchId: outcome.dispatchId, challengeId: outcome.challengeId, payee: outcome.payee,
      amountUsdcAtomic: outcome.amountUsdcAtomic, settlementRef: outcome.settlementRef };
    const next = outcome.status === 'credit'
      ? { ...evidence, type: 'credited', creditRef: outcome.creditRef, creditedUsdcAtomic: outcome.creditedUsdcAtomic }
      : { ...evidence, type: 'settled', issuerCardId: outcome.issuerCardId };
    if (order.state === 'issuing' && outcome.status === 'settled') {
      if (outcome.dispatchId !== order.dispatchId || outcome.challengeId !== order.challenge.id
        || outcome.payee !== order.challenge.payee || outcome.amountUsdcAtomic !== order.paymentUsdcAtomic
        || outcome.settlementRef !== order.settlementRef) {
        throw new Error('The issuer result could not be matched to the existing card payment.');
      }
      if (!outcome.issuerCardId || order.issuerCardId === outcome.issuerCardId) return order;
      return orders.advance(order.id, { ...evidence, type: 'issuerCardRecorded', issuerCardId: outcome.issuerCardId });
    }
    try { return await orders.advance(order.id, next); }
    catch (error) {
      const current = await orders.get(order.id);
      if (current?.settlementRef && current.settlementRef === outcome.settlementRef
        && current.dispatchId === outcome.dispatchId && current.issuerCardId === outcome.issuerCardId
        && (outcome.status !== 'credit' || current.creditRef === outcome.creditRef)) return current;
      throw error;
    }
  }

  return Object.freeze({
    async submit(orderId, { approval, envelope } = {}) {
      const order = await orders.get(orderId);
      if (order?.dispatchId) return orders.recoverInterrupted(orderId);
      if (order?.state !== 'paymentReview') throw new Error('Review the card payment before approval.');
      const proof = await verifyPayment({ order, approval, envelope });
      if (typeof proof?.dispatchId !== 'string') throw new Error('The signed card payment could not be verified.');
      const balance = await readSpendableBalance(order.payer);
      if (balance?.payer !== order.payer) throw new Error('Could not verify the card wallet’s current balance.');
      if (planCardFunding(order.paymentUsdcAtomic, balance.availableUsdcAtomic).shortfallUsdcAtomic !== '0') {
        throw new Error('The card wallet now needs more USDC. Review the amount before approving a payment.');
      }
      const attempt = await orders.claimDispatch(orderId, { dispatchId: proof.dispatchId, approval,
        availableUsdcAtomic: balance.availableUsdcAtomic });
      if (!attempt.claimed) return attempt.order;
      let outcome;
      try { outcome = await sendPayment({ order: attempt.order, proof }); }
      catch { return orders.recoverInterrupted(orderId); }
      return record(attempt.order, outcome);
    },
    async checkStatus(orderId) {
      const order = await orders.get(orderId);
      if (!order || !['dispatching', 'uncertain', 'issuing'].includes(order.state)
        || (order.state === 'issuing' && order.issuerCardId)) return order;
      return record(order, await readOutcome(order));
    },
  });
}
