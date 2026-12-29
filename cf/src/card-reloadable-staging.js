import { isSignature } from '../../web/sol/plain/guard.js';
import { createCardReloadableTopUps } from './card-reloadable-topups.js';
import { createLasoReloadableTopUp } from './laso-reloadable-topup.js';

const MOCK = 'https://issuer.example.invalid';
const MOCK_AUTHORIZATION = 'Bearer staging.synthetic.issuer';
const REPLAY_WINDOW_MS = 24 * 60 * 60 * 1_000;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const credited = (order) => order?.state === 'credited' && order.delivery === 'credited'
  && typeof order.topUpId === 'string' && isSignature(order.paymentSignature);

function reloadableCardId(card) {
  return card?.card_type === 'Reloadable' && card.reusable === true
    && typeof card.card_id === 'string' && ID.test(card.card_id) ? card.card_id : null;
}

// Mock issuance consumes the already credited order. It has no payment envelope,
// signing or broadcast capability. Only an injected mock can receive these calls.
function mockIssuance({ storage, codec, mockFetch, session, now }) {
  function actionFor(order) {
    const name = 'cards:staging:reloadable-issuance:v1:' + order.id;
    const scope = JSON.stringify([name, session.ownerId, order.payer]);
    const binding = JSON.stringify([order.topUpId, order.paymentSignature]);
    const body = JSON.stringify({ usd_amount: order.faceCents / 100, reusable: true });
    const legacyBody = JSON.stringify({ amount: order.faceCents / 100, reusable: true });

    const write = async (tx, value) => tx.put(name, await codec.seal(scope, JSON.stringify(value)));
    async function read(tx) {
      const sealed = await tx.get(name);
      if (sealed == null) return null;
      const saved = JSON.parse(await codec.open(scope, sealed));
      if (!saved || saved.binding !== binding || (saved.body !== body && saved.body !== legacyBody)
        || typeof saved.key !== 'string'
        || !UUID.test(saved.key) || !Number.isSafeInteger(saved.startedAt) || saved.startedAt < 0
        || (saved.cardId !== undefined && (typeof saved.cardId !== 'string' || !ID.test(saved.cardId)))) {
        throw new Error('Invalid staging issuance record.');
      }
      return saved;
    }
    return { read, write, binding, body };
  }

  function status(action, body) {
    if (!action) return { state: 'notStarted' };
    if (action.cardId) return { state: 'ready', cardId: action.cardId };
    // A prior mock request cannot be replayed under a different body.
    if (action.body !== body) return { state: 'unavailable' };
    const age = now() - action.startedAt;
    return { state: age >= 0 && age < REPLAY_WINDOW_MS ? 'pending' : 'expired' };
  }

  async function request(path, init = {}, requireReplay = false) {
    const response = await mockFetch(MOCK + path, {
      redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(7_500), ...init,
      headers: { accept: 'application/json', authorization: MOCK_AUTHORIZATION, ...init.headers },
    });
    if (response.status !== 200 || response.redirected || (response.url && response.url !== MOCK + path)
      || (requireReplay && response.headers.get('idempotency-replayed') !== 'true')) return null;
    return response.json();
  }

  return {
    async inspect(order) {
      if (!mockFetch || !credited(order)) return { state: 'unavailable' };
      const { read, body } = actionFor(order);
      return status(await storage.transaction(read), body);
    },
    async resume(order, begin = false) {
      if (!mockFetch || !credited(order)) return { state: 'unavailable' };
      const { read, write, binding, body } = actionFor(order);
      const reservation = await storage.transaction(async tx => {
        const stored = await read(tx);
        if (stored || !begin) return { action: stored, first: false };
        const action = { binding, body, key: crypto.randomUUID(), startedAt: now() };
        await write(tx, action);
        return { action, first: true };
      });
      const { action, first } = reservation;
      const issuance = status(action, body);
      if (issuance.state !== 'pending' || (begin && !first)) return issuance;
      let cardId;
      try {
        const created = await request('/create-reloadable-card', {
          method: 'POST', body: action.body,
          headers: { 'content-type': 'application/json', 'idempotency-key': action.key },
        }, !first);
        cardId = reloadableCardId(created?.card);
        if (!cardId || created.card.balance !== order.faceCents / 100) return status(action, body);
        const found = await request('/get-card-data?card_id=' + cardId);
        if (reloadableCardId(found) !== cardId) return status(action, body);
      } catch {
        return status(action, body);
      }
      return storage.transaction(async tx => {
        const current = await read(tx);
        if (current?.key !== action.key || (current.cardId && current.cardId !== cardId)) {
          throw new Error('Conflicting staging card records.');
        }
        if (!current.cardId) await write(tx, { ...current, cardId });
        return { state: 'ready', cardId };
      });
    },
  };
}

export function createReloadableStagingOperations({ ownership, credentials, payerStorage, codec,
  verifyFinalizedPayment, payees, feePayers, fetchFn, mockFetch, fail, now, ...adapters }) {
  const issuer = createLasoReloadableTopUp({ ownership, credentials, verifyFinalizedPayment,
    payToAllowlist: payees, feePayerAllowlist: feePayers, fetchFn, now });
  const provider = {
    readIssuerStatus: issuer.readIssuerStatus, quote: issuer.quote, readTopUp: issuer.readTopUp,
    sendTopUp() { throw new Error('Reloadable staging cannot send payments.'); },
  };

  async function account(session) {
    const link = await ownership.getLink(session);
    if (!link) return null;
    const { ownerId, payer } = link;
    const storage = await payerStorage({ ownerId, payer });
    const topUps = createCardReloadableTopUps({ ...adapters, session, payer, ownership, storage, codec,
      provider, payees, feePayers, now });
    const issuance = mockIssuance({ storage, codec, mockFetch, session, now });
    return { payer, topUps, issuance };
  }

  async function requireAccount(session) {
    const current = await account(session);
    if (!current) throw fail('link_required');
    return current;
  }

  const result = async (order, issuance) => ({ order, issuance: await issuance.inspect(order) });

  return {
    async reloadableBootstrap({ session }) {
      const current = await account(session);
      if (!current) return { payer: null, issuerConnected: false, issuance: { state: 'unavailable' } };
      const { payer, topUps, issuance } = current;
      const issuerConnected = (await credentials.readForService(session, payer))?.expiresAt > now();
      return { payer, issuerConnected, ...await result(await topUps.latest(), issuance) };
    },
    async reloadableBegin({ session, faceCents }) {
      const { topUps, issuance } = await requireAccount(session);
      const previous = await topUps.latest();
      if (previous && previous.state !== 'cancelled') {
        if (previous.faceCents !== faceCents) throw fail('order_locked');
        return result(previous, issuance);
      }
      return result(await topUps.begin(faceCents), issuance);
    },
    async reloadableReview({ session, orderId }) {
      const { topUps, issuance } = await requireAccount(session);
      const { order, approval } = await topUps.reviewPayment(orderId);
      return { ...await result(order, issuance), quote: approval };
    },
    async reloadableReconcile({ session, orderId }) {
      const { topUps, issuance } = await requireAccount(session);
      const checked = await topUps.checkFunding(orderId);
      const order = await topUps.reconcile(checked.id);
      return { order, issuance: await issuance.resume(order) };
    },
    async reloadableCreateCard({ session, orderId }) {
      const { topUps, issuance } = await requireAccount(session);
      const order = await topUps.get(orderId);
      if (!mockFetch) throw fail('not_found');
      if (!credited(order)) throw fail('order_locked');
      return { order, issuance: await issuance.resume(order, true) };
    },
  };
}
