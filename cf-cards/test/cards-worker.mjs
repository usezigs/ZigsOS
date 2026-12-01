// End-to-end test for the standalone Laso U.S. Prepaid Cards Worker (cf-cards/).
// Uses disposable Ed25519 keys, in-memory CardsStore DO, and synthetic Laso/Solana mocks.
import assert from 'node:assert/strict';
import { createCardsWorkerHandler, CardsStore } from '../src/index.js';
import { createLasoPrepaidFetch } from '../src/laso-prepaid-fetch.js';
import {
  buildLasoPrepaidMessage,
  deriveAssociatedTokenAddress,
} from '../src/solana-v0-message.js';
import { cardAccountLinkMessage } from '../../web/card-account-link.js';
import { CARD_SOLANA_CHAIN, lasoCardSignIn, lasoCardSignInHeader } from '../../web/card-laso-signin.js';
import { LASO_SOLANA_NETWORK, LASO_SOLANA_USDC } from '../../cf/src/laso-card-quotes.js';
import { base58 } from '../../web/sol/docs.js';
import { GENESIS, toBase64 } from '../../web/sol/plain/guard.js';

const APP_ORIGIN = 'https://app.zigs.app';
const CARDS_ORIGIN = APP_ORIGIN;
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const encode = new TextEncoder();
const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const b58 = (bytes) => base58(toHex(bytes));
const json64 = (obj) => toBase64(encode.encode(JSON.stringify(obj)));

async function makeEd25519Signer() {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return {
    address: b58(pubRaw),
    pubRaw,
    async sign(bytes) {
      return new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, pair.privateKey, bytes));
    },
  };
}

function makeFakeDoNamespace() {
  const instances = new Map();
  function makeState() {
    const map = new Map();
    const sql = {
      exec(query, ...params) {
        if (query.startsWith('CREATE TABLE')) return { toArray: () => [] };
        if (query.startsWith('SELECT value FROM cards_kv')) {
          const val = map.get(params[0]);
          return { toArray: () => (val === undefined ? [] : [{ value: val }]) };
        }
        if (query.startsWith('INSERT OR REPLACE INTO cards_kv')) {
          map.set(params[0], params[1]);
          return { toArray: () => [] };
        }
        if (query.startsWith('DELETE FROM cards_kv')) {
          map.delete(params[0]);
          return { toArray: () => [] };
        }
        throw new Error('Unexpected SQL in test: ' + query);
      },
    };
    return {
      storage: {
        sql,
        transactionSync(cb) {
          const snap = new Map(map);
          try {
            return cb();
          } catch (err) {
            map.clear();
            for (const [k, v] of snap.entries()) map.set(k, v);
            throw err;
          }
        },
      },
    };
  }
  return {
    idFromName: (name) => name,
    get(id) {
      if (!instances.has(id)) instances.set(id, new CardsStore(makeState()));
      return instances.get(id);
    },
  };
}

function extractCookie(res) {
  const raw = res.headers.get('set-cookie');
  return raw ? raw.split(';')[0] : '';
}

async function req(handler, path, { method = 'GET', origin = APP_ORIGIN, cookie = '', body } = {}) {
  const headers = {};
  if (origin) headers.origin = origin;
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return handler(new Request(`${CARDS_ORIGIN}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }));
}

// 1. Default-off behavior
{
  const offHandler = await createCardsWorkerHandler({ CARDS_ENABLED: '0', CARDS_APP_ORIGIN: APP_ORIGIN });
  const cfgRes = await req(offHandler, '/api/cards/config');
  assert.equal(cfgRes.status, 200);
  const cfg = await cfgRes.json();
  assert.equal(cfg.enabled, false);
  assert.equal(cfg.product, 'usa_prepaid_card');

  const pilotRes = await req(offHandler, '/api/cards/pilot');
  assert.equal(pilotRes.status, 404);
}

// 2. Live enabled flow with synthetic Laso & Solana Mainnet RPC
const userA = await makeEd25519Signer();
const userB = await makeEd25519Signer();
const payee = await makeEd25519Signer();
const feePayer = await makeEd25519Signer();
const blockhash = b58(new Uint8Array(32).fill(9));
const txSig = b58(new Uint8Array(64).fill(7));
const payerAta = await deriveAssociatedTokenAddress({
  owner: userA.address, mint: LASO_SOLANA_USDC, tokenProgram: TOKEN_PROGRAM,
});

const now = 1_800_000_000_000;
let availableUsdc = '10000000'; // $10.00 initially (shortfall for $50 card)
let settledTxBase64 = null;
const issuedCardId = 'card_laso_test_001';

const mockRpc = async (method, params) => {
  if (method === 'getGenesisHash') return GENESIS.mainnet;
  if (method === 'isBlockhashValid') return { context: { slot: 100 }, value: params[0] === blockhash };
  if (method === 'getAccountInfo') {
    assert.equal(params[0], payerAta);
    return {
      context: { slot: 100 },
      value: {
        owner: TOKEN_PROGRAM,
        executable: false,
        data: {
          program: 'spl-token',
          parsed: {
            type: 'account',
            info: {
              mint: LASO_SOLANA_USDC,
              owner: userA.address,
              state: 'initialized',
              isNative: false,
              tokenAmount: { amount: availableUsdc, decimals: 6 },
            },
          },
        },
      },
    };
  }
  if (method === 'getTransaction') {
    assert.equal(params[0], txSig);
    return {
      slot: 105,
      version: 0,
      meta: { err: null },
      transaction: [settledTxBase64, 'base64'],
    };
  }
  throw new Error(`Unexpected RPC method: ${method}`);
};

const mockLasoFetch = async (url, init) => {
  const u = new URL(url);
  assert.equal(u.origin, 'https://laso.finance');
  const headers = new Headers(init?.headers);

  if (u.pathname === '/auth') {
    if (!headers.has('sign-in-with-x')) {
      const info = {
        domain: 'laso.finance',
        uri: 'https://laso.finance/auth',
        version: '1',
        nonce: 'lasoNonce12345678',
        statement: 'Sign in to Laso Finance',
        resources: ['https://laso.finance/auth'],
        issuedAt: new Date(now).toISOString(),
        expirationTime: new Date(now + 300_000).toISOString(),
      };
      const envelope = {
        x402Version: 2,
        accepts: [],
        extensions: {
          'sign-in-with-x': {
            info,
            supportedChains: [{ chainId: CARD_SOLANA_CHAIN, type: 'ed25519' }],
            schema: { title: 'Laso' },
          },
        },
      };
      return Response.json({}, { status: 402, headers: { 'payment-required': json64(envelope) } });
    }
    return Response.json({
      user_id: userA.address.toLowerCase(),
      auth: {
        id_token: 'laso.jwt.token',
        refresh_token: 'laso.refresh.token',
        expires_in: '3600',
      },
    });
  }

  if (u.pathname === '/get-pricing') {
    return Response.json({
      products: [{
        product: 'usa_prepaid_card',
        route: '/get-card',
        amount_currencies: ['USD'],
        min_amount: 5,
        max_amount: 1000,
        fee_rate: 0,
        min_fee: 0,
      }],
    });
  }

  if (u.pathname === '/get-card') {
    const paymentHeader = headers.get('payment-signature');
    if (!paymentHeader) {
      const required = json64({
        x402Version: 2,
        resource: { url: u.href },
        accepts: [{
          scheme: 'exact',
          network: LASO_SOLANA_NETWORK,
          asset: LASO_SOLANA_USDC,
          amount: '50000000',
          payTo: payee.address,
          maxTimeoutSeconds: 60,
          extra: { feePayer: feePayer.address, recentBlockhash: blockhash },
        }],
      });
      return new Response(JSON.stringify({ error: 'payment_required' }), {
        status: 402,
        headers: { 'content-type': 'application/json', 'payment-required': required },
      });
    }
    const receipt = json64({
      success: true,
      network: LASO_SOLANA_NETWORK,
      transaction: txSig,
      payer: userA.address,
    });
    return new Response(JSON.stringify({
      card: {
        card_id: issuedCardId,
        status: 'pending',
        country: 'US',
        card_type: 'Non-Reloadable U.S.',
        usd_amount: 50,
      },
    }), {
      status: 200,
      headers: { 'content-type': 'application/json', 'payment-response': receipt },
    });
  }

  if (u.pathname === '/get-card-data') {
    assert.equal(headers.get('authorization'), 'Bearer laso.jwt.token');
    return Response.json({
      card_id: issuedCardId,
      status: 'ready',
      country: 'US',
      card_type: 'Non-Reloadable U.S.',
      usd_amount: 50,
      card_details: {
        card_number: '4242424242424242',
        exp_month: 12,
        exp_year: 2028,
        available_balance: 50,
        cvv: '999',
      },
    });
  }

  throw new Error(`Unexpected Laso request: ${u.href}`);
};

const handler = await createCardsWorkerHandler({
  CARDS_ENABLED: '1',
  CARDS_APP_ORIGIN: APP_ORIGIN,
  CARDS_CHAIN_RECOVERY: '1',
  CARDS_STORAGE_KEY: toBase64(crypto.getRandomValues(new Uint8Array(32))),
  CARDS_SESSION_SECRET: toBase64(crypto.getRandomValues(new Uint8Array(32))),
  LASO_PAYEES: payee.address,
  LASO_FEE_PAYERS: feePayer.address,
  CARDS_STORE: makeFakeDoNamespace(),
}, { rpc: mockRpc, fetchFn: mockLasoFetch, now: () => now });

// Config enabled
const liveCfg = await (await req(handler, '/api/cards/config')).json();
assert.equal(liveCfg.enabled, true);

// Wrong origin rejected on preflight and session
assert.equal((await req(handler, '/api/cards/config', { method: 'OPTIONS', origin: 'https://evil.example' })).status, 403);
assert.equal((await req(handler, '/api/cards/session/challenge', {
  method: 'POST', origin: 'https://evil.example', body: { ownerPubkey: userA.address },
})).status, 403);

// Sign in User A via Ed25519 challenge-response
async function signIn(signer) {
  const chRes = await req(handler, '/api/cards/session/challenge', {
    method: 'POST', body: { ownerPubkey: signer.address },
  });
  assert.equal(chRes.status, 200);
  const ch = await chRes.json();
  const sig = await signer.sign(encode.encode(ch.message));
  const vRes = await req(handler, '/api/cards/session/verify', {
    method: 'POST', body: { ownerPubkey: signer.address, nonce: ch.nonce, signature: toBase64(sig) },
  });
  assert.equal(vRes.status, 200);
  const cookie = extractCookie(vRes);
  assert.ok(cookie.startsWith('zigs_cards_sid='));
  return { cookie, session: await vRes.json() };
}

const { cookie: cookieA } = await signIn(userA);
const { cookie: cookieB } = await signIn(userB);

// Bootstrap before link
const boot0 = await (await req(handler, '/api/cards/pilot', { cookie: cookieA })).json();
assert.equal(boot0.payer, null);
assert.equal(boot0.issuerConnected, false);

// Link card account for User A
const linkStart = await (await req(handler, '/api/cards/pilot/account/link/begin', {
  method: 'POST', cookie: cookieA, body: { payer: userA.address },
})).json();
const linkMsg = cardAccountLinkMessage(linkStart);
const linkSig = toBase64(await userA.sign(encode.encode(linkMsg)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const linkFinish = await req(handler, '/api/cards/pilot/account/link/finish', {
  method: 'POST', cookie: cookieA, body: { nonce: linkStart.nonce, signature: linkSig },
});
assert.equal(linkFinish.status, 200);

// Connect Laso issuer session for User A
const issStart = await (await req(handler, '/api/cards/pilot/issuer/connect/begin', {
  method: 'POST', cookie: cookieA, body: {},
})).json();
const { fields: issFields, message: issMsg } = lasoCardSignIn(issStart.challenge, userA.address, now);
const issSigBytes = await userA.sign(encode.encode(issMsg));
const issHeader = lasoCardSignInHeader(issFields, issSigBytes);
const issFinish = await req(handler, '/api/cards/pilot/issuer/connect/finish', {
  method: 'POST', cookie: cookieA, body: { header: issHeader },
});
assert.equal(issFinish.status, 200);

// Insufficient USDC returns shortfall
const shortRes = await req(handler, '/api/cards/pilot/orders', {
  method: 'POST', cookie: cookieA, body: { faceCents: 5000 },
});
assert.equal(shortRes.status, 200);
const shortBody = await shortRes.json();
assert.equal(shortBody.state, 'needsUsdc');
assert.equal(shortBody.shortfallUsdcAtomic, '40000000');

// Fund payer with $50 USDC and request quote
availableUsdc = '50000000';
const orderRes = await req(handler, '/api/cards/pilot/orders', {
  method: 'POST', cookie: cookieA, body: { faceCents: 5000 },
});
assert.equal(orderRes.status, 200);
const orderBody = await orderRes.json();
assert.equal(orderBody.order.state, 'funded');

const reviewRes = await req(handler, `/api/cards/pilot/orders/${orderBody.order.id}/review`, {
  method: 'POST', cookie: cookieA, body: {},
});
assert.equal(reviewRes.status, 200);
const reviewBody = await reviewRes.json();
assert.equal(reviewBody.order.state, 'paymentReview');

// Build exact Solana v0 message, sign with User A, wrap in x402 envelope
const msgBytes = await buildLasoPrepaidMessage({
  payer: userA.address,
  payTo: payee.address,
  feePayer: feePayer.address,
  paymentUsdcAtomic: '50000000',
  recentBlockhash: blockhash,
  memoHex: '0123456789abcdef0123456789abcdef',
});
const payerSig = await userA.sign(msgBytes);
const txWire = new Uint8Array(1 + 64 + 64 + msgBytes.length);
txWire[0] = 2;
txWire.set(payerSig, 65);
txWire.set(msgBytes, 129);

// Finalized tx has sponsor sig in slot 0
const finalizedWire = new Uint8Array(txWire);
finalizedWire.set(new Uint8Array(64).fill(7), 1);
settledTxBase64 = toBase64(finalizedWire);

const envelope = json64({
  x402Version: 2,
  resource: { url: 'https://laso.finance/get-card?amount=50' },
  accepted: {
    scheme: 'exact',
    network: LASO_SOLANA_NETWORK,
    asset: LASO_SOLANA_USDC,
    amount: '50000000',
    payTo: payee.address,
    maxTimeoutSeconds: 60,
    extra: { feePayer: feePayer.address, recentBlockhash: blockhash },
  },
  payload: { transaction: toBase64(txWire) },
});

const submitRes = await req(handler, `/api/cards/pilot/orders/${reviewBody.order.id}/submit`, {
  method: 'POST', cookie: cookieA, body: { challengeId: reviewBody.order.challenge.id, envelope },
});
assert.equal(submitRes.status, 200);
const submitted = await submitRes.json();
assert.equal(submitted.order.state, 'issuing');

// Reconcile polls Laso /get-card-data and transitions order to ready
const recRes = await req(handler, `/api/cards/pilot/orders/${reviewBody.order.id}/reconcile`, {
  method: 'POST', cookie: cookieA, body: {},
});
assert.equal(recRes.status, 200);
const recBody = await recRes.json();
assert.equal(recBody.order.state, 'ready');

// User B is completely isolated and cannot read User A's card
const crossRead = await req(handler, `/api/cards/pilot/cards/${reviewBody.order.id}`, {
  cookie: cookieB,
});
assert.equal(crossRead.status, 409);

// User A reads masked card summary (no PAN/CVV leaked)
const cardRes = await req(handler, `/api/cards/pilot/cards/${reviewBody.order.id}`, {
  cookie: cookieA,
});
assert.equal(cardRes.status, 200);
const cardBody = await cardRes.json();
assert.equal(cardBody.lastFour, '4242');
assert.equal(cardBody.card_number, undefined);
assert.equal(cardBody.cvv, undefined);

// Logout invalidates cookie
const logoutRes = await req(handler, '/api/cards/session/logout', { method: 'POST', cookie: cookieA });
assert.equal(logoutRes.status, 200);
assert.equal((await req(handler, '/api/cards/pilot')).status, 401);

// Outbound Laso fetch uses redirect:'manual' (workerd-safe) and rejects 3xx responses
{
  let seenRedirect = null;
  const wrapped = createLasoPrepaidFetch(async (_url, init) => {
    seenRedirect = init.redirect;
    return new Response(null, { status: 302, headers: { location: 'https://evil.example/' } });
  });
  await assert.rejects(
    wrapped('https://laso.finance/auth', { method: 'GET', redirect: 'error', headers: { accept: 'application/json' } }),
    /Blocked outbound Laso redirect/,
  );
  assert.equal(seenRedirect, 'manual');
}

console.log('cf-cards worker e2e: ok');
