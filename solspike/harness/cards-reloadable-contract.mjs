// Uses the reviewed x402 SDK in an isolated installation. No fixture path can
// reach a real RPC, issuer, customer identity, or live signing authority.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { connectReloadableStaging,
  rehearseReloadableIssuance } from './cards-reloadable-issuance-fixture.mjs';
import { createCardReloadableTopUps } from '../../cf/src/card-reloadable-topups.js';
import { createLasoReloadableTopUp } from '../../cf/src/laso-reloadable-topup.js';
import { createCardFinalityVerifier } from '../../cf/src/card-pilot-payment-proof.js';
import { createCardPilotStorageCodec } from '../../cf/src/card-pilot-storage.js';
import { createLocalCardAccounts } from '../../web/card-account.js';
import { createCardReloadableTopUp } from '../../web/card-reloadable-topup.js';
import { CARD_SOLANA_CHAIN } from '../../web/card-laso-signin.js';
import { CARD_USDC_MINT } from '../../web/card-payment-signer.js';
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
const json64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64');
const rpcUrl = 'http://127.0.0.1:9/';
const resource = 'https://laso.finance/fund-card-balance?amount=5.25';
const tokenProgram = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const now = () => 1_800_000_000_000;
const stagingOrigin = 'https://staging.zigs.app';
const ownerId = 'test:card-holder';
const session = { ownerId, sessionId: 'test:session' };
const linked = { ownerId, payer: undefined };
const storageRecords = new Map();
let tail = Promise.resolve();

const storage = { transaction(callback) {
  const result = tail.then(async () => {
    const draft = new Map(storageRecords);
    const value = await callback({ get: (key) => draft.get(key), put: (key, next) => draft.set(key,
      next), delete: (key) => draft.delete(key) });
    storageRecords.clear();
    for (const [key, record] of draft) storageRecords.set(key, record);
    return value;
  });
  tail = result.catch(() => {});
  return result;
} };

const codec = await createCardPilotStorageCodec(crypto.getRandomValues(new Uint8Array(32)));
const backupKey = await aesKey(new Uint8Array(32).fill(71));
engine.initSync({ module: readFileSync(new URL('../../web/pkg/zigs_engine_bg.wasm',
  import.meta.url)) });
sol.initSync({ module: readFileSync(new URL('../../web/sol/wasm/sol_wasm_bg.wasm',
  import.meta.url)) });
const [merchant, sponsor, group] = await Promise.all([
  kit.generateKeyPairSigner(), kit.generateKeyPairSigner(), kit.generateKeyPairSigner(),
]);
const deriveAssociatedTokenAddress = async (fields) => (await findAssociatedTokenPda(fields))[0];
const decodeMessage = (message) => kit.getCompiledTransactionMessageDecoder().decode(message);
const encodeMessage = (message) => kit.getCompiledTransactionMessageEncoder().encode(message);
const payees = [merchant.address], feePayers = [sponsor.address];
const policy = { deriveAssociatedTokenAddress, decodeMessage, payees, feePayers };
const accountRecords = new Map();
let passkeyApprovals = 0;
const accounts = createLocalCardAccounts({ now, audience: stagingOrigin,
  store: { get: (id) => accountRecords.get(id), add: (id, record) => accountRecords.set(id, record),
    replace(id, old, record) { assert.equal(accountRecords.get(id), old); accountRecords.set(id,
      record); } },
  passkey: { create: async () => ({ rec: { cred: 'fixture-credential', salt: 'fixture-salt' },
    key: backupKey }),
    unlock: async () => { passkeyApprovals++; return backupKey; } },
  backupCrypto: { seal: engine.backupSeal, open: engine.backupOpen },
  paymentPolicy: policy, reloadableTopUpPolicy: policy,
});
const { payer } = await accounts.create(ownerId, { linkedPayer: null });
linked.payer = payer;
const phrase = 'temporary synthetic card recovery phrase';
await accounts.verifyBackup(ownerId, await accounts.makeBackup(ownerId, phrase, phrase), phrase);
const tokenAccount = await deriveAssociatedTokenAddress({ owner: payer, tokenProgram,
  mint: CARD_USDC_MINT });
const ownership = { getLink: async (current) =>
  current.ownerId === ownerId ? { ...linked } : null };
const idToken = 'fixture.issuer.token';
const credentials = { readForService: async () => ({ idToken, expiresAt: now() + 3600_000 }) };
const blockhash = nearBase58(new Uint8Array(32).fill(90));
const withdrawalSignature = nearBase58(new Uint8Array(64).fill(91));
const proposalId = 'test:usdc-withdrawal';
const expiredProposal = 'test:expired-withdrawal';
const topUpId = 'test:issuer-top-up';
const paymentUsdcAtomic = '5250000';
const accepted = { scheme: 'exact', network: CARD_SOLANA_CHAIN, asset: CARD_USDC_MINT,
  amount: paymentUsdcAtomic,
  payTo: merchant.address, maxTimeoutSeconds: 300, extra: { feePayer: sponsor.address,
    recentBlockhash: blockhash } };
let available = '2250000', finalWithdrawal = false, wrongWithdrawalAmount = false,
  wrongProposal = false;
let issuerLinked = false, paid = 0, paymentSignature, settledWire, chainFinalized = false,
  mismatch = false;
let delivery = null;

const rpc = async (method, params) => {
  if (method === 'getGenesisHash') return GENESIS.mainnet;
  if (method === 'isBlockhashValid') return { value: params[0] === blockhash,
    context: { slot: 1 } };
  if (method === 'getAccountInfo') {
    assert.equal(params[0], tokenAccount);
    return { context: { slot: 1 }, value: { owner: tokenProgram, executable: false, data: {
      program: 'spl-token', parsed: { type: 'account', info: { owner: payer, mint: CARD_USDC_MINT,
        isNative: false,
        state: 'initialized', tokenAmount: { amount: available, decimals: 6 } } },
    } } };
  }
  assert.equal(method, 'getTransaction');
  assert.equal(params[0], paymentSignature);
  if (!chainFinalized) return null;
  const bytes = Buffer.from(settledWire, 'base64');
  if (mismatch) bytes[bytes.length - 1] ^= 1;
  return { slot: 20, version: 0, meta: { err: null }, transaction: [bytes.toString('base64'),
    'base64'] };
};

async function fetchIssuer(url, init) {
  const headers = new Headers(init.headers);
  if (url === 'https://laso.finance/get-card-issuer-status') {
    assert.equal(headers.get('authorization'), 'Bearer ' + idToken);
    return Response.json({ status: issuerLinked ? 'linked' : 'kyc_required' });
  }
  if (url === 'https://laso.finance/list-card-transactions?limit=20') {
    assert.equal(headers.get('authorization'), 'Bearer ' + idToken);
    return Response.json({ top_ups: delivery ? [{ top_up_id: topUpId, status: delivery,
      amount: 5.25,
      payer_address: payer, payment_network: 'solana',
        payment_transaction_hash: paymentSignature }] : [] });
  }
  assert.equal(url, resource);
  assert.equal(headers.get('authorization'), null);
  if (!headers.get('payment-signature')) {
    return new Response(null, { status: 402, headers: { 'payment-required': json64({
      x402Version: 2, resource: { url }, accepts: [accepted],
    }) } });
  }

  paid++;
  const { payload } = JSON.parse(Buffer.from(headers.get('payment-signature'), 'base64'));
  const signed = kit.getTransactionDecoder().decode(Buffer.from(payload.transaction, 'base64'));
  const [sponsorSignature] = await sponsor.signTransactions([signed]);
  paymentSignature = nearBase58(sponsorSignature[sponsor.address]);
  settledWire = Buffer.from(kit.getTransactionEncoder().encode({ ...signed,
    signatures: { ...signed.signatures, ...sponsorSignature } })).toString('base64');
  throw new Error('Synthetic connection lost after payment dispatch.');
}
const issuer = createLasoReloadableTopUp({ ownership, credentials, payToAllowlist: payees,
  feePayerAllowlist: feePayers, verifyFinalizedPayment: createCardFinalityVerifier({ rpc }), now,
    fetchFn: fetchIssuer });


const source = {
  async readProposal({ orderId, proposalId, expected }) {
    return { ...expected, orderId, proposalId, sourceOwner: group.address,
      ...(wrongProposal ? { tokenAccount: group.address } : {}) };
  },
  async readOutcome({ orderId, expected }) {
    if (expected.proposalId === expiredProposal) return { ...expected, orderId, status: 'expired' };
    if (!finalWithdrawal) return null;
    return { ...expected, orderId, status: 'finalized', signature: withdrawalSignature,
      ...(wrongWithdrawalAmount ? { amountUsdcAtomic: '2999999' } : {}) };
  },
};
const serviceFor = (settings = {}) => createCardReloadableTopUps({ session, payer, ownership,
  storage, codec,
  provider: issuer, withdrawal: source, rpc, decodeMessage, encodeMessage,
    deriveAssociatedTokenAddress,
  verifyWalletSignatureStrict: sol.sol_fee_verify, payees, feePayers, now, ...settings });
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  assert.equal(request.url, rpcUrl);
  const query = await request.json();
  let value;
  if (query.method === 'getAccountInfo') {
    assert.equal(query.params[0], CARD_USDC_MINT);
    const mint = Buffer.alloc(82);
    mint[44] = 6;
    mint[45] = 1;
    value = { data: [mint.toString('base64'), 'base64'], executable: false, owner: tokenProgram,
      lamports: 1, rentEpoch: 0, space: 82 };
  } else {
    assert.equal(query.method, 'getLatestBlockhash');
    value = { blockhash, lastValidBlockHeight: 50 };
  }
  return Response.json({ jsonrpc: '2.0', id: query.id, result: { context: { slot: 1 }, value } });
};

try {
  const service = serviceFor();
  assert.equal((await service.issuerStatus()).status, 'kyc_required');
  await assert.rejects(service.begin(525), /Complete Laso/);
  issuerLinked = true;
  const openStaging = await connectReloadableStaging({ payer, session, accountSigner: accounts,
    storage, codec,
    now, idToken, origin: stagingOrigin, options: {
      rpc, decodeMessage, encodeMessage, deriveAssociatedTokenAddress,
        verifyWalletSignatureStrict: sol.sol_fee_verify,
      payees, feePayers, fetchFn(url, init) {
        assert.equal(new Headers(init.headers).has('payment-signature'), false);
        return fetchIssuer(url, init);
      },
    } });
  const stage = openStaging().cards;
  assert.deepEqual(await stage.bootstrap(), { payer, issuerConnected: true,
    issuance: { state: 'unavailable' } });
  const initial = await stage.quoteOrder(525, { payer });
  const order = await service.begin(525);
  assert.equal(initial.order.id, order.id);
  assert.equal(initial.order.shortfallUsdcAtomic, '3000000');
  assert.equal(order.state, 'needsFunding');
  assert.equal(order.funding.shortfallUsdcAtomic, '3000000');
  await assert.rejects(serviceFor({ withdrawal: undefined }).withdrawalRequest(order.id),
    /unavailable/);
  assert.deepEqual(await service.withdrawalRequest(order.id), { network: CARD_SOLANA_CHAIN,
    asset: CARD_USDC_MINT,
    payer, tokenAccount, amountUsdcAtomic: '3000000' });
  await assert.rejects(serviceFor({ session: { ownerId: 'test:other-owner',
    sessionId: 'test:other-session' } })
    .get(order.id), /could not be verified/);

  wrongProposal = true;
  await assert.rejects(service.trackWithdrawal(order.id, proposalId), /could not be verified/);
  wrongProposal = false;
  await assert.rejects(service.trackWithdrawal(order.id, undefined), /could not be verified/);
  assert.equal((await service.trackWithdrawal(order.id, expiredProposal)).state,
    'awaitingWithdrawal');
  assert.equal((await service.checkFunding(order.id)).state, 'needsFunding');
  await assert.rejects(service.trackWithdrawal(order.id, expiredProposal), /could not be verified/);
  assert.equal((await service.trackWithdrawal(order.id, proposalId)).state, 'awaitingWithdrawal');
  await assert.rejects(service.reviewPayment(order.id), /fresh quote/);
  await assert.rejects(service.cancel(order.id), /existing withdrawal/);
  assert.equal((await service.checkFunding(order.id)).state, 'awaitingWithdrawal');
  finalWithdrawal = true;
  wrongWithdrawalAmount = true;
  await assert.rejects(service.checkFunding(order.id), /could not be verified/);
  wrongWithdrawalAmount = false;
  const observed = await service.checkFunding(order.id);
  assert.equal(observed.state, 'needsFunding');
  assert.equal(observed.withdrawalConfirmed, withdrawalSignature);
  available = '5250000';
  const reopened = serviceFor();
  assert.equal((await reopened.checkFunding(order.id)).state, 'funded');
  const stageReview = await stage.reviewOrder(order.id, { payer, faceCents: 525 });
  assert.equal(stageReview.order.state, 'paymentReview');
  assert.deepEqual(stageReview.quote, { network: CARD_SOLANA_CHAIN, providerFeeUsdcAtomic: '0',
    validUntil: now() + 300_000 });

  const buildPaymentPayload = ({ signer, x402Version, requirements }) =>
    new ExactSvmScheme(signer, { rpcUrl,
      transactionVersions: [0] }).createPaymentPayload(x402Version, requirements);
  const browserOptions = { ownerId, payer, accounts, deriveAssociatedTokenAddress, payees,
    feePayers, now, buildPaymentPayload };
  const skipped = serviceFor({ provider: { ...issuer,
    async sendTopUp() { return { status: 'notSent' }; } } });
  const beforeDispatch = createCardReloadableTopUp({ ...browserOptions, api: skipped });
  const stale = await beforeDispatch.reviewPayment(order.id);
  const unsent = await beforeDispatch.submit(stale);
  assert.equal(unsent.state, 'funded');
  assert.equal(unsent.dispatchSkipped, true);
  assert.equal(paid, 0);

  let postedEnvelope;
  const checkout = createCardReloadableTopUp({ ...browserOptions, api: { ...reopened,
    async submit(id, input) {
      postedEnvelope = input.envelope;
      const tampered = JSON.parse(Buffer.from(input.envelope, 'base64'));
      tampered.resource.url = 'https://laso.finance/get-card?amount=5.25';
      await assert.rejects(reopened.submit(id, { ...input, envelope: json64(tampered) }),
        /could not be verified/);
      assert.equal(paid, 0);
      await Promise.all([reopened.submit(id, input), service.submit(id, input)]);
      return reopened.get(id);
    },
  } });
  const review = await checkout.reviewPayment(order.id);
  assert.notEqual(review.order.challenge.id, stale.order.challenge.id);
  const reviewFields = { order: { ...review.order, ownerId }, terms: review.approval };
  const previous = passkeyApprovals;
  await assert.rejects(accounts.paymentSigner(ownerId, payer, reviewFields), /differs/);
  assert.equal(passkeyApprovals, previous);
  assert.equal((await checkout.submit(review)).state, 'uncertain');
  assert.equal(passkeyApprovals, previous + 1);
  assert.equal(paid, 1);
  assert.equal((await service.get(order.id)).state, 'uncertain');

  delivery = 'bridging';
  assert.equal((await service.reconcile(order.id)).state, 'uncertain');
  chainFinalized = true;
  mismatch = true;
  assert.equal((await service.reconcile(order.id)).state, 'uncertain');
  mismatch = false;
  assert.equal((await service.reconcile(order.id)).delivery, 'bridging');
  delivery = 'delivered';
  assert.equal((await service.reconcile(order.id)).state, 'deliveryPending');
  delivery = 'bridging';
  assert.equal((await service.reconcile(order.id)).delivery, 'delivered');
  const uncredited = await service.get(order.id);
  await rehearseReloadableIssuance({ funding: uncredited, credit: () => { delivery = 'credited'; },
    session,
    storage, codec, now, origin: stagingOrigin, openStaging });
  const final = await service.get(order.id);
  assert.equal(final.state, 'credited');
  assert.equal(final.topUpId, topUpId);
  assert.equal(final.paymentSignature, paymentSignature);
  assert.equal(paid, 1);
  assert.ok([idToken, topUpId, postedEnvelope].every((secret) =>
    [...storageRecords.values()].every((sealed) => !sealed.includes(secret))));
  console.log('Reloadable Cards: one synthetic top-up, one issuance, and the original card ID '
    + 'recovered after both lost replies.');
} finally {
  globalThis.fetch = realFetch;
}
