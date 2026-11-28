// Uses the audited SDK in an isolated test installation. The HTTP, issuer and
// RPC boundaries are synthetic. Every signature uses a disposable fixture key.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createCardUsdcPilot } from '../../cf/src/card-usdc-pilot.js';
import { createCardStagingPreflight } from '../../cf/src/card-staging-preflight.js';
import { createCardPilotStorageCodec } from '../../cf/src/card-pilot-storage.js';
import { LASO_CARD_PRODUCT, LASO_SOLANA_NETWORK,
  LASO_SOLANA_USDC } from '../../cf/src/laso-card-quotes.js';
import { createLocalCardAccounts } from '../../web/card-account.js';
import { createCardPilotClient } from '../../web/card-pilot-client.js';
import { nearBase58 } from '../../web/near-quote-signature.js';
import { GENESIS } from '../../web/sol/plain/guard.js';
import { aesKey } from '../../web/vault.js';
import * as engine from '../../web/pkg/zigs_engine.js';
import * as sol from '../../web/sol/wasm/sol_wasm.js';

const modules = process.env.ZIGS_X402_MODULE_DIR;
assert.ok(modules, 'Set ZIGS_X402_MODULE_DIR to the isolated SDK project directory.');
const require = createRequire(resolve(modules, 'package.json'));
const kit = require('@solana/kit');
const { findAssociatedTokenPda } = require('@solana-program/token');
const { ExactSvmScheme } = require('@x402/svm/exact/client');
const serialize = Buffer.from;
const json64 = (value) => serialize(JSON.stringify(value)).toString('base64');
const origin = 'https://staging.zigs.app';
const issuer = 'https://laso.finance';
const rpcOrigin = 'http://127.0.0.1:9/';
const tokenProgram = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
let blockhash = nearBase58(new Uint8Array(32).fill(42));
const now = 1_800_000_000_000;
const session = { ownerId: 'example-cardholder', sessionId: 'example-session' };
const other = { ownerId: 'example-other-cardholder', sessionId: 'example-other-session' };
const [payee, sponsor] = await Promise.all([kit.generateKeyPairSigner(),
  kit.generateKeyPairSigner()]);
const deriveAssociatedTokenAddress = async ({ owner, mint, tokenProgram }) =>
  (await findAssociatedTokenPda({ owner, mint, tokenProgram }))[0];
const decodeMessage = (bytes) => kit.getCompiledTransactionMessageDecoder().decode(bytes);
const encodeMessage = (message) => kit.getCompiledTransactionMessageEncoder().encode(message);
const realFetch = globalThis.fetch;

function memoryStorage() {
  let data = new Map(), pending = Promise.resolve();
  return {
    get records() { return [...data.values()]; },
    transaction(callback) {
      const result = pending.then(async () => {
        const next = new Map(data);
        const value = await callback({ get: (key) => next.get(key), put: (key,
          value) => next.set(key, value),
          delete: (key) => next.delete(key) });
        data = next;
        return value;
      });
      pending = result.catch(() => {});
      return result;
    },
  };
}

engine.initSync({ module: readFileSync(new URL('../../web/pkg/zigs_engine_bg.wasm',
  import.meta.url)) });
sol.initSync({ module: readFileSync(new URL('../../web/sol/wasm/sol_wasm_bg.wasm',
  import.meta.url)) });
const vaultKey = await aesKey(new Uint8Array(32).fill(7));
const accountRecords = new Map();
let approvals = 0;
const accounts = createLocalCardAccounts({ now: () => now, audience: origin,
  store: { get: (owner) => accountRecords.get(owner), add: (owner,
    record) => accountRecords.set(owner, record),
    replace(owner, previous, record) { assert.equal(accountRecords.get(owner),
      previous); accountRecords.set(owner, record); } },
  passkey: { create: async () => ({ rec: { cred: 'example-credential', salt: 'example-salt' },
    key: vaultKey }),
    unlock: async () => { approvals++; return vaultKey; } },
  backupCrypto: { seal: engine.backupSeal, open: engine.backupOpen },
  paymentPolicy: { payees: [payee.address], feePayers: [sponsor.address], decodeMessage,
    deriveAssociatedTokenAddress },
});
const { payer } = await accounts.create(session.ownerId, { linkedPayer: null });
const passphrase = 'example temporary backup passphrase';
await accounts.verifyBackup(session.ownerId, await accounts.makeBackup(session.ownerId, passphrase,
  passphrase), passphrase);
const payerAta = await deriveAssociatedTokenAddress({ owner: payer, mint: LASO_SOLANA_USDC,
  tokenProgram });
const ownerStorage = memoryStorage(), payerStore = memoryStorage();
const codec = await createCardPilotStorageCodec(crypto.getRandomValues(new Uint8Array(32)));
const idToken = 'sample.id.signature', refreshToken = 'sample-refresh-token';
let cardId = 'example-issued-card';
let finalized = false, paidRequests = 0, statusRequests = 0, available = '2250000',
  loseResponse = false;
let wrongFinalizedMessage = false;
let signature, settledWire, lastSubmit;
let chainGenesis = GENESIS.mainnet, historyRows = null, historyRequests = 0;
const otherFinalizedTransactions = new Map();
const providerCalls = [];
function fixtureSignatureHistory(args) {
  assert.deepEqual(args, [payer, { commitment: 'finalized', limit: 20 }]);
  historyRequests++;
  if (historyRows === null) throw new Error('Synthetic RPC history unavailable.');
  return historyRows;
}

const rpc = async (method, args) => {
  if (method === 'getGenesisHash') return chainGenesis;
  if (method === 'isBlockhashValid') {
    assert.deepEqual(args[1], { commitment: 'confirmed' });
    return { context: { slot: 42 }, value: args[0] === blockhash };
  }
  if (method === 'getAccountInfo') {
    assert.equal(args[0], payerAta);
    assert.deepEqual(args[1], { commitment: 'finalized', encoding: 'jsonParsed' });
    return { context: { slot: 42 }, value: { owner: tokenProgram, executable: false,
      data: { program: 'spl-token', parsed: { type: 'account', info: { mint: LASO_SOLANA_USDC,
        owner: payer,
        state: 'initialized', isNative: false, tokenAmount: { amount: available,
          decimals: 6 } } } } } };
  }
  if (method === 'getSignaturesForAddress') return fixtureSignatureHistory(args);
  assert.equal(method, 'getTransaction');
  const otherTransaction = otherFinalizedTransactions.get(args[0]);
  if (otherTransaction) return otherTransaction;
  assert.deepEqual(args, [signature, { commitment: 'finalized', encoding: 'base64',
    maxSupportedTransactionVersion: 0 }]);
  if (!finalized) return null;
  const bytes = serialize(settledWire, 'base64');
  if (wrongFinalizedMessage) bytes[bytes.length - 1] ^= 1;
  return { slot: 42, meta: { err: null }, version: 0, transaction: [bytes.toString('base64'),
    'base64'] };
};

async function fetchIssuer(url, options) {
  providerCalls.push(url);
  const headers = new Headers(options.headers);
  assert.equal(options.redirect, 'error');
  assert.equal(options.credentials, 'omit');
  if (url === issuer + '/get-pricing') return Response.json({ products: [{
    product: LASO_CARD_PRODUCT,
    min_amount: 5, max_amount: 1000, amount_currencies: ['USD'], route: '/get-card', fee_rate: 0,
      min_fee: 0 }] });
  if (url === issuer + '/auth') {
    if (headers.get('SIGN-IN-WITH-X')) return Response.json({ user_id: payer.toLowerCase(),
      auth: { id_token: idToken, refresh_token: refreshToken, expires_in: '3600' } });
    const info = { domain: 'laso.finance', uri: url, version: '1', nonce: 'examplesignin123',
      statement: 'Sign in to Laso Finance', resources: [url], issuedAt: new Date(now).toISOString(),
      expirationTime: new Date(now + 300_000).toISOString() };
    return new Response(null, { status: 402, headers: { 'payment-required': json64({ x402Version: 2,
      extensions: { 'sign-in-with-x': { info, supportedChains: [{ chainId: LASO_SOLANA_NETWORK,
        type: 'ed25519' }] } } }) } });
  }
  if (url === issuer + '/get-card-data?card_id=' + cardId) {
    assert.equal(headers.get('authorization'), 'Bearer ' + idToken);
    statusRequests++;
    return Response.json({ card_id: cardId, usd_amount: 5.25, country: 'US', status: 'ready',
      card_details: { card_number: '0000000000004242', exp_month: 12, exp_year: 2030,
        available_balance: 5.24 } });
  }
  assert.equal(url, issuer + '/get-card?amount=5.25');
  const envelope = headers.get('PAYMENT-SIGNATURE');
  if (!envelope) return new Response(null, { status: 402, headers: { 'payment-required': json64({
    x402Version: 2, resource: { url }, accepts: [{ scheme: 'exact', network: LASO_SOLANA_NETWORK,
      asset: LASO_SOLANA_USDC, amount: '5250000', payTo: payee.address, maxTimeoutSeconds: 300,
      extra: { feePayer: sponsor.address, recentBlockhash: blockhash } }],
  }) } });
  paidRequests++;
  const { payload } = JSON.parse(serialize(envelope, 'base64'));
  const transaction = kit.getTransactionDecoder().decode(serialize(payload.transaction, 'base64'));
  const [sponsorSignature] = await sponsor.signTransactions([transaction]);
  signature = nearBase58(sponsorSignature[sponsor.address]);
  settledWire = serialize(kit.getTransactionEncoder().encode({ ...transaction,
    signatures: { ...transaction.signatures, ...sponsorSignature } })).toString('base64');
  if (loseResponse) throw new Error('Synthetic loss after dispatch.');
  return Response.json({ user_id: 'example-opaque-issuer-owner', card: { card_id: cardId,
    country: 'US', usd_amount: 5.25, status: 'pending' } }, {
    headers: { 'payment-response': json64({ success: true, network: LASO_SOLANA_NETWORK,
      transaction: signature, payer }) },
  });
}

function currentHandler(factory = createCardUsdcPilot, options = {}) {
  return factory({ ...options, enabled: true, origin, codec, ownerStorage, now: () => now, rpc,
    fetchFn: fetchIssuer,
    payerStorage: ({ ownerId, payer: address }) => {
      assert.equal(ownerId, session.ownerId);
      assert.equal(address, payer);
      return payerStore;
    },
    authenticate: (request) => {
      const id = request.headers.get('x-isolated-test-session');
      return [session, other].find(({ sessionId }) => sessionId === id);
    },
    checkEligibility: () => true, verifyWalletSignatureStrict: sol.sol_fee_verify,
    decodeMessage, encodeMessage, deriveAssociatedTokenAddress, payees: [payee.address],
      feePayers: [sponsor.address] });
}

function clientFor(handler, identity = session) {
  return createCardPilotClient({ origin, accounts, now: () => now,
    fetchFn: (url, options) => {
      const headers = new Headers(options.headers);
      if (options.body) headers.set('origin', origin);
      if (identity) headers.set('x-isolated-test-session', identity.sessionId);
      const request = new Request(url, { ...options, headers });
      if (url.endsWith('/submit')) lastSubmit = request.clone();
      return handler(request);
    },
    async buildPaymentPayload({ signer, x402Version, requirements }) {
      const sdk = new ExactSvmScheme(signer, { rpcUrl: rpcOrigin, transactionVersions: [0] });
      return sdk.createPaymentPayload(x402Version, requirements);
    },
  });
}

globalThis.fetch = async (input, options) => {
  const request = new Request(input, options);
  assert.equal(request.url, rpcOrigin);
  const query = await request.json();
  let value;
  if (query.method === 'getAccountInfo') {
    assert.equal(query.params[0], LASO_SOLANA_USDC);
    const mint = Buffer.alloc(82);
    mint[44] = 6;
    mint[45] = 1;
    value = { data: [mint.toString('base64'), 'base64'], executable: false, owner: tokenProgram,
      lamports: 1, rentEpoch: 0, space: 82 };
  } else {
    assert.equal(query.method, 'getLatestBlockhash');
    value = { blockhash, lastValidBlockHeight: 42 };
  }
  return Response.json({ jsonrpc: '2.0', id: query.id, result: { context: { slot: 42 }, value } });
};

try {
  const base = origin + '/api/cards/pilot';
  assert.equal((await createCardUsdcPilot()(new Request(base))).status, 404);
  const staging = currentHandler(createCardStagingPreflight), preflight = clientFor(staging);
  const handler = currentHandler(), client = clientFor(handler);
  assert.equal((await createCardStagingPreflight({ origin })(new Request(base))).status, 404);
  assert.equal((await createCardStagingPreflight({ origin: 'https://zigs.app',
    enabled: true })(new Request(base))).status, 404);
  await assert.rejects(clientFor(staging, null).bootstrap(), { code: 'sign_in' });
  assert.deepEqual(await preflight.bootstrap(), { payer: null, issuerConnected: false });
  const link = await preflight.beginLink(payer);
  assert.equal((await preflight.completeLink(await accounts.signLink(session.ownerId, link))).payer,
    payer);

  const { challenge } = await preflight.beginIssuerSignIn();
  const header = await accounts.signLaso(session.ownerId, payer, challenge);
  assert.deepEqual(await preflight.completeIssuerSignIn(header), { issuerConnected: true,
    expiresAt: now + 3600_000 });
  const beforeShortfall = providerCalls.length;
  assert.deepEqual(await preflight.quoteOrder(525, { payer }), { state: 'needsUsdc',
    paymentUsdcAtomic: '5250000',
    availableUsdcAtomic: '2250000', shortfallUsdcAtomic: '3000000', receive: {
      payer, tokenAccount: payerAta, accountInitialized: true, network: LASO_SOLANA_NETWORK,
        mint: LASO_SOLANA_USDC,
    } });
  assert.equal(providerCalls.length, beforeShortfall);

  available = '5250000';
  const { order } = await preflight.quoteOrder(525);
  const unsigned = await preflight.reviewOrder(order.id);
  assert.equal(unsigned.approval.paymentUsdcAtomic, '5250000');
  assert.equal(unsigned.approval.network, LASO_SOLANA_NETWORK);
  const issuerReads = providerCalls.length;
  assert.equal((await staging(new Request(`${base}/orders/${order.id}/submit`, {
    method: 'POST', headers: { origin, 'x-isolated-test-session': session.sessionId },
      body: 'synthetic staging submit',
  }))).status, 404);
  assert.equal((await preflight.readOrder(order.id)).order.state, 'paymentReview');
  assert.equal(providerCalls.length, issuerReads);
  assert.equal(paidRequests, 0);
  assert.equal(order.state, 'funded');
  const expiredReview = await client.reviewOrder(order.id);
  blockhash = nearBase58(new Uint8Array(32).fill(43));
  await assert.rejects(client.submitOrder(expiredReview, { ownerId: session.ownerId }),
    { code: 'review_required' });
  assert.equal(paidRequests, 0);
  const review = await client.reviewOrder(order.id);
  assert.notEqual(review.order.challenge.id, expiredReview.order.challenge.id);
  const beforeApprovals = approvals;
  assert.equal((await client.submitOrder(review, { ownerId: session.ownerId })).order.state,
    'uncertain');
  assert.equal(approvals, beforeApprovals + 1);
  assert.equal(paidRequests, 1);
  assert.equal(statusRequests, 0);

  // A separate fixture-only handler creates the interrupted payment. Recovery
  // then uses the restarted staging composition, which cannot send it again.
  const resumedHandler = currentHandler(createCardStagingPreflight, { chainRecovery: true });
  const resumed = clientFor(resumedHandler);
  assert.equal((await resumedHandler(lastSubmit.clone())).status, 404);
  const replay = await currentHandler()(lastSubmit.clone());
  assert.equal((await replay.json()).order.state, 'uncertain');
  assert.equal((await resumed.reconcileOrder(order.id)).order.state, 'uncertain');
  assert.equal(historyRequests, 0,
    'the saved issuer receipt can check its own transaction directly');
  assert.equal(paidRequests, 1);
  const otherRequest = new Request(base + '/orders/' + order.id,
    { headers: { 'x-isolated-test-session': other.sessionId } });
  assert.notEqual((await resumedHandler(otherRequest)).status, 200);
  await assert.rejects(resumed.cancelOrder(order.id), { status: 409 });

  finalized = true;
  wrongFinalizedMessage = true;
  assert.equal((await resumed.reconcileOrder(order.id)).order.state, 'uncertain');
  wrongFinalizedMessage = false;
  assert.equal((await resumed.reconcileOrder(order.id)).order.state, 'ready');
  assert.equal((await resumed.bootstrap()).order.state, 'ready');
  assert.deepEqual(await resumed.readCard(order.id), { status: 'ready', displayState: 'ready',
    observedAt: now,
    lastFour: '4242', expiry: '12/30', balanceCents: 524 });

  const next = (await resumed.quoteOrder(525)).order;
  assert.equal((await resumed.cancelOrder(next.id)).order.state, 'cancelled');
  assert.equal((await resumed.bootstrap()).order.id, order.id);

  cardId = 'example-second-card';
  const second = (await resumed.quoteOrder(525)).order;
  const secondReview = await client.reviewOrder(second.id);
  assert.equal((await client.submitOrder(secondReview, { ownerId: session.ownerId })).order.state,
    'issuing');
  assert.equal((await resumed.reconcileOrder(second.id)).order.state, 'ready');
  assert.deepEqual((await resumed.listCards()).items.map(({ orderId }) => orderId), [second.id,
    order.id]);
  assert.deepEqual((await resumed.listCards(second.id)).items.map(({ orderId }) => orderId),
    [order.id]);

  const previousSignature = signature;
  otherFinalizedTransactions.set(previousSignature, { slot: 41, meta: { err: null }, version: 0,
    transaction: [settledWire, 'base64'] });
  loseResponse = true;
  const lost = (await resumed.quoteOrder(525)).order;
  const lostReview = await client.reviewOrder(lost.id);
  assert.equal((await client.submitOrder(lostReview, { ownerId: session.ownerId })).order.state,
    'uncertain');
  const paidBeforeLostRecovery = paidRequests;
  const providerCallsBeforeLostRecovery = providerCalls.length;
  const afterLoss = currentHandler(createCardStagingPreflight);
  const reopened = clientFor(afterLoss), secondTab = clientFor(afterLoss);
  const expectLostOrder = ({ order }) => {
    assert.equal(order.id, lost.id);
    assert.equal(order.state, 'uncertain');
    assert.equal(order.faceCents, lost.faceCents);
    assert.equal(order.paymentUsdcAtomic, lost.paymentUsdcAtomic);
  };
  expectLostOrder(await reopened.bootstrap());
  const checks = await Promise.all([
    reopened.reconcileOrder(lost.id), secondTab.reconcileOrder(lost.id), secondTab.quoteOrder(525),
  ]);
  checks.forEach(expectLostOrder);
  assert.equal(historyRequests, 0, 'history recovery is off without the explicit staging opt-in');

  const prototype = currentHandler(createCardStagingPreflight, { chainRecovery: true });
  const recoveryClient = clientFor(prototype), recoveryPeer = clientFor(prototype);
  const beforeChainRecovery = payerStore.records;
  const historyRow = (signature, slot) => ({ signature, slot, confirmationStatus: 'finalized',
    err: null, blockTime: Math.floor(now / 1000) });
  const current = historyRow(signature, 42), previous = historyRow(previousSignature, 41);
  await assert.rejects(clientFor(prototype, other).reconcileOrder(lost.id), { status: 409 });
  assert.equal(historyRequests, 0, 'an unrelated owner cannot trigger the RPC lookup');

  async function expectUnknownPayment() {
    const result = await recoveryClient.reconcileOrder(lost.id);
    expectLostOrder(result);
    assert.equal(result.chainPayment, undefined);
  }

  await expectUnknownPayment(); // RPC history is unavailable.
  historyRows = [previous];
  await expectUnknownPayment(); // Same price and payer, different approved message.
  historyRows = [current, previous];
  chainGenesis = 'example-other-chain';
  const beforeWrongChain = historyRequests;
  await expectUnknownPayment();
  assert.equal(historyRequests, beforeWrongChain);
  chainGenesis = GENESIS.mainnet;
  finalized = false;
  // History lists it, but the transaction cannot be verified as finalized.
  await expectUnknownPayment();
  finalized = true;
  wrongFinalizedMessage = true;
  await expectUnknownPayment();
  wrongFinalizedMessage = false;
  historyRows = [{ ...current, slot: 43 }, previous];
  await expectUnknownPayment();
  historyRows = [current, { ...previous, err: false }];
  await expectUnknownPayment(); // A malformed row cannot masquerade as a failed transaction.
  historyRows = [current, ...Array.from({ length: 19 }, (_, index) =>
    historyRow(nearBase58(new Uint8Array(64).fill(index + 2)), 42))];
  await expectUnknownPayment(); // A capped page has no boundary older than the order window.

  const duplicateWire = serialize(settledWire, 'base64');
  duplicateWire.fill(77, 1, 65);
  const duplicateSignature = nearBase58(duplicateWire.subarray(1, 65));
  otherFinalizedTransactions.set(duplicateSignature, { slot: 42, meta: { err: null }, version: 0,
    transaction: [duplicateWire.toString('base64'), 'base64'] });
  historyRows = [current, historyRow(duplicateSignature, 42)];
  await expectUnknownPayment(); // Two apparent matches cannot be attributed to one payment.
  historyRows = [{ ...current, blockTime: null }, previous];
  const observations = await Promise.all([recoveryClient.reconcileOrder(lost.id),
    recoveryPeer.reconcileOrder(lost.id)]);
  for (const result of observations) {
    expectLostOrder(result);
    assert.deepEqual(result.chainPayment, { signature, slot: 42 });
    assert.equal(result.order.issuerCardId, undefined);
    assert.equal(result.order.settlementRef, undefined);
  }
  assert.equal((await recoveryClient.readOrder(lost.id)).chainPayment, undefined);
  assert.deepEqual(payerStore.records, beforeChainRecovery,
    'the chain observation does not write to the order journal');
  await assert.rejects(recoveryClient.readCard(lost.id), { status: 404 });
  await assert.rejects(recoveryPeer.quoteOrder(526), { status: 409 });
  await assert.rejects(recoveryPeer.cancelOrder(lost.id), { status: 409 });
  assert.equal((await prototype(lastSubmit.clone())).status, 404);

  await assert.rejects(secondTab.quoteOrder(526), { status: 409 });
  await assert.rejects(reopened.reviewOrder(lost.id), { status: 409 });
  await assert.rejects(secondTab.cancelOrder(lost.id), { status: 409 });
  assert.equal((await afterLoss(lastSubmit.clone())).status, 404);
  expectLostOrder(await secondTab.bootstrap());
  assert.equal(providerCalls.length, providerCallsBeforeLostRecovery,
    'no issuer lookup without an attributable card');
  assert.equal(paidRequests, paidBeforeLostRecovery, 'recovery cannot cause a second paid request');
  assert.equal(paidRequests, 3, 'one outbound paid request for each distinct order');
  for (const sealed of [...ownerStorage.records, ...payerStore.records]) {
    assert.equal(typeof sealed, 'string');
    assert.ok([idToken, refreshToken, cardId,
      '0000000000004242'].every((value) => !sealed.includes(value)));
  }
  console.log('Laso staging: unsigned review, blocked redispatch, and exact chain-only recovery '
    + 'verified with mock RPC and issuer.');
} finally {
  globalThis.fetch = realFetch;
}
