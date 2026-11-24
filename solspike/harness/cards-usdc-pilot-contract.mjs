// Uses the audited SDK in an isolated test installation. The HTTP, issuer and
// RPC boundaries are synthetic. Every signature uses a disposable fixture key.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createCardUsdcPilot } from '../../cf/src/card-usdc-pilot.js';
import { createCardPilotStorageCodec } from '../../cf/src/card-pilot-storage.js';
import { LASO_CARD_PRODUCT, LASO_SOLANA_NETWORK, LASO_SOLANA_USDC } from '../../cf/src/laso-card-quotes.js';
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
const origin = 'https://wallet.example.invalid';
const issuer = 'https://laso.finance';
const rpcOrigin = 'http://127.0.0.1:9/';
const tokenProgram = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
let blockhash = nearBase58(new Uint8Array(32).fill(42));
const now = 1_800_000_000_000;
const session = { ownerId: 'example-cardholder', sessionId: 'example-session' };
const other = { ownerId: 'example-other-cardholder', sessionId: 'example-other-session' };
const [payee, sponsor] = await Promise.all([kit.generateKeyPairSigner(), kit.generateKeyPairSigner()]);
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
        const value = await callback({ get: (key) => next.get(key), put: (key, value) => next.set(key, value),
          delete: (key) => next.delete(key) });
        data = next;
        return value;
      });
      pending = result.catch(() => {});
      return result;
    },
  };
}

engine.initSync({ module: readFileSync(new URL('../../web/pkg/zigs_engine_bg.wasm', import.meta.url)) });
sol.initSync({ module: readFileSync(new URL('../../web/sol/wasm/sol_wasm_bg.wasm', import.meta.url)) });
const vaultKey = await aesKey(new Uint8Array(32).fill(7));
const accountRecords = new Map();
let approvals = 0;
const accounts = createLocalCardAccounts({ now: () => now, audience: origin,
  store: { get: (owner) => accountRecords.get(owner), add: (owner, record) => accountRecords.set(owner, record),
    replace(owner, previous, record) { assert.equal(accountRecords.get(owner), previous); accountRecords.set(owner, record); } },
  passkey: { create: async () => ({ rec: { cred: 'example-credential', salt: 'example-salt' }, key: vaultKey }),
    unlock: async () => { approvals++; return vaultKey; } },
  backupCrypto: { seal: engine.backupSeal, open: engine.backupOpen },
  paymentPolicy: { payees: [payee.address], feePayers: [sponsor.address], decodeMessage, deriveAssociatedTokenAddress },
});
const { payer } = await accounts.create(session.ownerId, { linkedPayer: null });
const passphrase = 'example temporary backup passphrase';
await accounts.verifyBackup(session.ownerId, await accounts.makeBackup(session.ownerId, passphrase, passphrase), passphrase);
const payerAta = await deriveAssociatedTokenAddress({ owner: payer, mint: LASO_SOLANA_USDC, tokenProgram });
const ownerStorage = memoryStorage(), payerStore = memoryStorage();
const codec = await createCardPilotStorageCodec(crypto.getRandomValues(new Uint8Array(32)));
const idToken = 'sample.id.signature', refreshToken = 'sample-refresh-token';
let cardId = 'example-issued-card';
let finalized = false, paidRequests = 0, statusRequests = 0, available = '2250000', loseResponse = false;
let wrongFinalizedMessage = false;
let signature, settledWire, lastSubmit;
const providerCalls = [];
const rpc = async (method, args) => {
  if (method === 'getGenesisHash') return GENESIS.mainnet;
  if (method === 'isBlockhashValid') {
    assert.deepEqual(args[1], { commitment: 'confirmed' });
    return { context: { slot: 42 }, value: args[0] === blockhash };
  }
  if (method === 'getAccountInfo') {
    assert.equal(args[0], payerAta);
    assert.deepEqual(args[1], { commitment: 'finalized', encoding: 'jsonParsed' });
    return { context: { slot: 42 }, value: { owner: tokenProgram, executable: false,
      data: { program: 'spl-token', parsed: { type: 'account', info: { mint: LASO_SOLANA_USDC, owner: payer,
        state: 'initialized', isNative: false, tokenAmount: { amount: available, decimals: 6 } } } } } };
  }
  assert.equal(method, 'getTransaction');
  assert.deepEqual(args, [signature, { commitment: 'finalized', encoding: 'base64', maxSupportedTransactionVersion: 0 }]);
  if (!finalized) return null;
  const bytes = serialize(settledWire, 'base64');
  if (wrongFinalizedMessage) bytes[bytes.length - 1] ^= 1;
  return { slot: 42, meta: { err: null }, version: 0, transaction: [bytes.toString('base64'), 'base64'] };
};

async function fetchIssuer(url, options) {
  providerCalls.push(url);
  assert.equal(options.redirect, 'error');
  assert.equal(options.credentials, 'omit');
  if (url === issuer + '/get-pricing') return Response.json({ products: [{ product: LASO_CARD_PRODUCT,
    min_amount: 5, max_amount: 1000, amount_currencies: ['USD'], route: '/get-card', fee_rate: 0, min_fee: 0 }] });
  if (url === issuer + '/auth') {
    if (options.headers['SIGN-IN-WITH-X']) return Response.json({ user_id: payer.toLowerCase(),
      auth: { id_token: idToken, refresh_token: refreshToken, expires_in: '3600' } });
    const info = { domain: 'laso.finance', uri: url, version: '1', nonce: 'examplesignin123',
      statement: 'Sign in to Laso Finance', resources: [url], issuedAt: new Date(now).toISOString(),
      expirationTime: new Date(now + 300_000).toISOString() };
    return new Response(null, { status: 402, headers: { 'payment-required': json64({ x402Version: 2,
      extensions: { 'sign-in-with-x': { info, supportedChains: [{ chainId: LASO_SOLANA_NETWORK, type: 'ed25519' }] } } }) } });
  }
  if (url === issuer + '/get-card-data?card_id=' + cardId) {
    assert.equal(options.headers.authorization, 'Bearer ' + idToken);
    statusRequests++;
    return Response.json({ card_id: cardId, usd_amount: 5.25, country: 'US', status: 'ready',
      card_details: { card_number: '0000000000004242', exp_month: 12, exp_year: 2030,
        available_balance: 5.24 } });
  }
  assert.equal(url, issuer + '/get-card?amount=5.25');
  const envelope = options.headers['PAYMENT-SIGNATURE'];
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
    headers: { 'payment-response': json64({ success: true, network: LASO_SOLANA_NETWORK, transaction: signature, payer }) },
  });
}

function currentHandler() {
  return createCardUsdcPilot({ enabled: true, origin, codec, ownerStorage, now: () => now, rpc, fetchFn: fetchIssuer,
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
    decodeMessage, encodeMessage, deriveAssociatedTokenAddress, payees: [payee.address], feePayers: [sponsor.address] });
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
  const handler = currentHandler(), client = clientFor(handler);
  await assert.rejects(clientFor(handler, null).bootstrap(), { code: 'sign_in' });
  assert.deepEqual(await client.bootstrap(), { payer: null, issuerConnected: false });
  const link = await client.beginLink(payer);
  assert.equal((await client.completeLink(await accounts.signLink(session.ownerId, link))).payer, payer);

  const { challenge } = await client.beginIssuerSignIn();
  const header = await accounts.signLaso(session.ownerId, payer, challenge);
  assert.deepEqual(await client.completeIssuerSignIn(header), { issuerConnected: true, expiresAt: now + 3600_000 });
  const beforeShortfall = providerCalls.length;
  assert.deepEqual(await client.quoteOrder(525, { payer }), { state: 'needsUsdc', paymentUsdcAtomic: '5250000',
    availableUsdcAtomic: '2250000', shortfallUsdcAtomic: '3000000', receive: {
      payer, tokenAccount: payerAta, accountInitialized: true, network: LASO_SOLANA_NETWORK, mint: LASO_SOLANA_USDC,
    } });
  assert.equal(providerCalls.length, beforeShortfall);

  available = '5250000';
  const { order } = await client.quoteOrder(525);
  assert.equal(order.state, 'funded');
  const expiredReview = await client.reviewOrder(order.id);
  blockhash = nearBase58(new Uint8Array(32).fill(43));
  await assert.rejects(client.submitOrder(expiredReview, { ownerId: session.ownerId }), { code: 'review_required' });
  assert.equal(paidRequests, 0);
  const review = await client.reviewOrder(order.id);
  assert.notEqual(review.order.challenge.id, expiredReview.order.challenge.id);
  const beforeApprovals = approvals;
  assert.equal((await client.submitOrder(review, { ownerId: session.ownerId })).order.state, 'uncertain');
  assert.equal(approvals, beforeApprovals + 1);
  assert.equal(paidRequests, 1);
  assert.equal(statusRequests, 0);

  const resumedHandler = currentHandler(), resumed = clientFor(resumedHandler);
  const replay = await resumedHandler(lastSubmit.clone());
  assert.equal((await replay.json()).order.state, 'uncertain');
  assert.equal((await resumed.reconcileOrder(order.id)).order.state, 'uncertain');
  assert.equal(paidRequests, 1);
  const otherRequest = new Request(base + '/orders/' + order.id, { headers: { 'x-isolated-test-session': other.sessionId } });
  assert.notEqual((await resumedHandler(otherRequest)).status, 200);
  await assert.rejects(resumed.cancelOrder(order.id), { status: 409 });

  finalized = true;
  wrongFinalizedMessage = true;
  assert.equal((await resumed.reconcileOrder(order.id)).order.state, 'uncertain');
  wrongFinalizedMessage = false;
  assert.equal((await resumed.reconcileOrder(order.id)).order.state, 'ready');
  assert.equal((await resumed.bootstrap()).order.state, 'ready');
  assert.deepEqual(await resumed.readCard(order.id), { status: 'ready', displayState: 'ready', observedAt: now,
    lastFour: '4242', expiry: '12/30', balanceCents: 524 });

  const next = (await resumed.quoteOrder(525)).order;
  assert.equal((await resumed.cancelOrder(next.id)).order.state, 'cancelled');
  assert.equal((await resumed.bootstrap()).order.id, order.id);

  cardId = 'example-second-card';
  const second = (await resumed.quoteOrder(525)).order;
  const secondReview = await resumed.reviewOrder(second.id);
  assert.equal((await resumed.submitOrder(secondReview, { ownerId: session.ownerId })).order.state, 'issuing');
  assert.equal((await resumed.reconcileOrder(second.id)).order.state, 'ready');
  assert.deepEqual((await resumed.listCards()).items.map(({ orderId }) => orderId), [second.id, order.id]);
  assert.deepEqual((await resumed.listCards(second.id)).items.map(({ orderId }) => orderId), [order.id]);

  loseResponse = true;
  const lost = (await resumed.quoteOrder(525)).order;
  const lostReview = await resumed.reviewOrder(lost.id);
  assert.equal((await resumed.submitOrder(lostReview, { ownerId: session.ownerId })).order.state, 'uncertain');
  assert.equal((await resumed.reconcileOrder(lost.id)).order.state, 'uncertain');
  assert.equal(paidRequests, 3, 'one outbound paid request for each distinct order');
  for (const sealed of [...ownerStorage.records, ...payerStore.records]) {
    assert.equal(typeof sealed, 'string');
    assert.ok([idToken, refreshToken, cardId, '0000000000004242'].every((value) => !sealed.includes(value)));
  }
  console.log('Cards pilot: scoped USDC checkout, one approval and dispatch, finality, masked issuance and lost response verified locally.');
} finally {
  globalThis.fetch = realFetch;
}
