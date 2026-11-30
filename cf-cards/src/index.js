// Standalone Cloudflare Worker for Zigs Laso U.S. Prepaid Cards.
// Deployed completely separately from the Zigs coordination relay (cf/).
import { createCardChainRecovery } from '../../cf/src/card-pilot-chain-recovery.js';
import { createCardPilotStorageCodec } from '../../cf/src/card-pilot-storage.js';
import { createCardUsdcPilot } from '../../cf/src/card-usdc-pilot.js';
import { base64Bytes, isAddress } from '../../web/sol/plain/guard.js';
import { CardsStore, createDurableObjectStorage } from './cards-store-do.js';
import { createLasoPrepaidFetch } from './laso-prepaid-fetch.js';
import { createOwnerSessionAuth } from './owner-session.js';
import {
  decodeMessage,
  deriveAssociatedTokenAddress,
  encodeMessage,
  verifyWalletSignatureStrict,
} from './solana-v0-message.js';

export { CardsStore };

const SECURITY_HEADERS = Object.freeze({
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
});

function parseAddressList(value) {
  if (typeof value !== 'string' || !value.trim()) return [];
  return value.split(',').map((item) => item.trim()).filter(isAddress);
}

function parseAllowlist(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const entries = value.split(',').map((item) => item.trim()).filter(Boolean);
  return entries.length ? new Set(entries) : null;
}

function createSolanaRpc(rpcUrl, fetchFn = fetch) {
  if (typeof rpcUrl !== 'string' || !/^https?:\/\//.test(rpcUrl)) {
    throw new Error('HELIUS_MAINNET_URL secret must be a valid HTTP(S) URL.');
  }
  return async function rpc(method, params = []) {
    const res = await fetchFn(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Solana RPC HTTP ${res.status}`);
    const body = await res.json();
    if (body?.error) throw new Error('Solana RPC returned an error.');
    return body?.result;
  };
}

function withCors(response, requestOrigin, allowedOrigin) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  if (requestOrigin && requestOrigin === allowedOrigin) {
    headers.set('access-control-allow-origin', allowedOrigin);
    headers.set('access-control-allow-credentials', 'true');
    headers.set('vary', 'Origin');
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function preflightResponse(requestOrigin, allowedOrigin) {
  if (!requestOrigin || requestOrigin !== allowedOrigin) {
    return new Response(null, { status: 403, headers: SECURITY_HEADERS });
  }
  return new Response(null, {
    status: 204,
    headers: {
      ...SECURITY_HEADERS,
      'access-control-allow-origin': allowedOrigin,
      'access-control-allow-credentials': 'true',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
      'access-control-max-age': '600',
      vary: 'Origin',
    },
  });
}

function checkOriginHeader(request, allowedOrigin) {
  const origin = request.headers.get('origin');
  return !origin || origin === allowedOrigin;
}

function normalizeLocalProxyRequest(request, appOrigin) {
  const appUrl = new URL(appOrigin);
  if (appUrl.protocol !== 'http:' || appUrl.hostname !== '127.0.0.1') return request;
  const rawUrl = new URL(request.url);
  if (rawUrl.origin === appOrigin) return request;
  const headers = new Headers(request.headers);
  const rawOrigin = headers.get('origin');
  if (rawOrigin && rawOrigin === rawUrl.origin) headers.set('origin', appOrigin);
  return new Request(new URL(rawUrl.pathname + rawUrl.search, appOrigin).href, {
    method: request.method,
    headers,
    body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
  });
}

export async function createCardsWorkerHandler(env, overrides = {}) {
  const appOrigin = (env.CARDS_APP_ORIGIN || 'https://app.zigs.app').replace(/\/+$/, '');
  const enabled = env.CARDS_ENABLED === '1';
  const now = overrides.now ?? Date.now;
  const rawFetch = overrides.fetchFn ?? fetch;

  let pilot = null;
  let sessionAuth = null;
  let activeRpc = null;
  let activeAllowlist = null;
  let configuredPayees = [];
  let configuredFeePayers = [];

  if (enabled) {
    const storageKey = base64Bytes(env.CARDS_STORAGE_KEY || '');
    const sessionSecret = base64Bytes(env.CARDS_SESSION_SECRET || '');
    const payees = parseAddressList(env.LASO_PAYEES);
    const feePayers = parseAddressList(env.LASO_FEE_PAYERS);
    if (!storageKey || storageKey.length !== 32) {
      throw new Error('CARDS_STORAGE_KEY must be a base64-encoded 32-byte key.');
    }
    if (!sessionSecret || sessionSecret.length !== 32) {
      throw new Error('CARDS_SESSION_SECRET must be a base64-encoded 32-byte key.');
    }
    if (!payees.length || !feePayers.length) {
      throw new Error('LASO_PAYEES and LASO_FEE_PAYERS must each list at least one Solana address.');
    }
    configuredPayees = payees;
    configuredFeePayers = feePayers;

    const codec = await createCardPilotStorageCodec(storageKey);
    sessionAuth = await createOwnerSessionAuth({ secretBytes: sessionSecret, origin: appOrigin, now });
    const allowlist = parseAllowlist(env.CARDS_ALLOWLIST);
    activeAllowlist = allowlist;
    const rpc = overrides.rpc ?? createSolanaRpc(env.HELIUS_MAINNET_URL, rawFetch);
    activeRpc = rpc;
    const readChainPayment = env.CARDS_CHAIN_RECOVERY === '1'
      ? createCardChainRecovery({ rpc })
      : undefined;

    const storageFor = overrides.storageFor ?? ((name) => {
      const id = env.CARDS_STORE.idFromName(name);
      return createDurableObjectStorage(env.CARDS_STORE.get(id));
    });

    pilot = createCardUsdcPilot({
      enabled: true,
      origin: appOrigin,
      authenticate: sessionAuth.authenticate,
      checkEligibility: async ({ ownerId }) => (!allowlist || allowlist.has(ownerId)),
      ownerStorage: storageFor('owner-registry'),
      payerStorage: async ({ ownerId, payer }) => storageFor(`payer:${ownerId}:${payer}`),
      codec,
      verifyWalletSignatureStrict,
      decodeMessage,
      encodeMessage,
      deriveAssociatedTokenAddress,
      payees,
      feePayers,
      rpc,
      readChainPayment,
      fetchFn: createLasoPrepaidFetch(rawFetch),
      now,
    });
  }

  return async function handle(rawRequest) {
    const request = normalizeLocalProxyRequest(rawRequest, appOrigin);
    const requestOrigin = request.headers.get('origin');
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return preflightResponse(requestOrigin, appOrigin);

    const isRateLimited = request.method !== 'GET' || url.pathname === '/api/cards/blockhash';
    if (env.CARDS_PER_IP && isRateLimited) {
      const key = request.headers.get('cf-connecting-ip') || 'unknown';
      const { success } = await env.CARDS_PER_IP.limit({ key });
      if (!success) {
        return withCors(Response.json({ error: 'temporarily_unavailable' }, { status: 429 }),
          requestOrigin, appOrigin);
      }
    }

    if (request.method === 'GET' && url.pathname === '/api/cards/config') {
      return withCors(Response.json({
        enabled,
        product: 'usa_prepaid_card',
        network: 'solana:mainnet',
        ...(enabled ? { payees: configuredPayees, feePayers: configuredFeePayers } : {}),
      }), requestOrigin, appOrigin);
    }

    if (!enabled || !pilot || !sessionAuth) {
      return withCors(Response.json({ error: 'not_found' }, { status: 404 }),
        requestOrigin, appOrigin);
    }

    if (url.pathname.startsWith('/api/cards/session/')) {
      if (request.method !== 'POST') {
        return withCors(Response.json({ error: 'method_not_allowed' }, { status: 405 }),
          requestOrigin, appOrigin);
      }
      if (!checkOriginHeader(request, appOrigin)) {
        return withCors(Response.json({ error: 'invalid_origin' }, { status: 403 }),
          requestOrigin, appOrigin);
      }
      if (url.pathname === '/api/cards/session/challenge') {
        return withCors(await sessionAuth.handleChallenge(request), requestOrigin, appOrigin);
      }
      if (url.pathname === '/api/cards/session/verify') {
        return withCors(await sessionAuth.handleVerify(request), requestOrigin, appOrigin);
      }
      if (url.pathname === '/api/cards/session/logout') {
        return withCors(sessionAuth.handleLogout(), requestOrigin, appOrigin);
      }
      return withCors(Response.json({ error: 'not_found' }, { status: 404 }),
        requestOrigin, appOrigin);
    }

    if (request.method === 'GET' && url.pathname === '/api/cards/blockhash') {
      const auth = await sessionAuth.authenticate(request);
      if (!auth) {
        return withCors(Response.json({ error: 'unauthenticated' }, { status: 401 }),
          requestOrigin, appOrigin);
      }
      if (activeAllowlist && !activeAllowlist.has(auth.ownerId)) {
        return withCors(Response.json({ error: 'ineligible' }, { status: 403 }),
          requestOrigin, appOrigin);
      }
      const res = await activeRpc('getLatestBlockhash', [{ commitment: 'finalized' }]);
      const blockhash = res?.value?.blockhash;
      if (!isAddress(blockhash)) {
        return withCors(Response.json({ error: 'temporarily_unavailable' }, { status: 503 }),
          requestOrigin, appOrigin);
      }
      return withCors(Response.json({ blockhash }), requestOrigin, appOrigin);
    }

    if (url.pathname.startsWith('/api/cards/pilot')) {
      return withCors(await pilot(request), requestOrigin, appOrigin);
    }

    return withCors(Response.json({ error: 'not_found' }, { status: 404 }),
      requestOrigin, appOrigin);
  };
}

let cachedHandler = null;
let cachedKey = null;

export default {
  async fetch(request, env) {
    const key = `${env.CARDS_ENABLED}|${env.CARDS_APP_ORIGIN}|${env.LASO_PAYEES}|${env.LASO_FEE_PAYERS}`;
    if (!cachedHandler || cachedKey !== key) {
      cachedHandler = await createCardsWorkerHandler(env);
      cachedKey = key;
    }
    return cachedHandler(request);
  },
};
