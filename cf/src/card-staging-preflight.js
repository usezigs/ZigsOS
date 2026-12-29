import { createCardUsdcPilot } from './card-usdc-pilot.js';
import { createCardChainRecovery } from './card-pilot-chain-recovery.js';

const STAGING_ORIGIN = 'https://staging.zigs.app';
const LASO_ORIGIN = 'https://laso.finance';
const SUBMIT = /^\/api\/cards\/pilot\/orders\/[A-Za-z0-9:_%-]{1,480}\/submit$/;
const ALLOWED_HEADERS = new Set(['accept', 'authorization', 'sign-in-with-x']);

const unavailable = () => Response.json({ error: 'not_found' }, {
  status: 404, headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff' },
});

// This transport can request unsigned terms, bind an issuer session and read status.
// Paid requests and redirects are excluded independently of the browser and HTTP route.
export function lasoPreflightFetch(fetchFn = fetch, { reloadable = false } = {}) {
  return (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const authenticatedRead = url.pathname === '/get-card-data'
      && /^\?card_id=[A-Za-z0-9_-]{1,128}$/.test(url.search);
    const reloadableRead = reloadable && ((url.pathname === '/get-card-issuer-status' && url.search === '')
      || (url.pathname === '/list-card-transactions' && url.search === '?limit=20'));
    const auth = url.pathname === '/auth' && url.search === '';
    const unsigned = (url.pathname === '/get-pricing' && url.search === '')
      || ((url.pathname === '/get-card' || (reloadable && url.pathname === '/fund-card-balance'))
        && /^\?amount=[0-9]{1,6}(?:\.[0-9]{1,2})?$/.test(url.search));
    const authorization = request.headers.get('authorization');
    const headerValid = [...request.headers.keys()].every(key => ALLOWED_HEADERS.has(key))
      && (authorization === null || ((authenticatedRead || reloadableRead) && /^Bearer [A-Za-z0-9._-]+$/.test(authorization)))
      && (!request.headers.has('sign-in-with-x') || auth);
    if (request.method !== 'GET' || url.origin !== LASO_ORIGIN || url.username || url.password || url.hash
      || !(unsigned || auth || authenticatedRead || (reloadableRead && authorization)) || !headerValid) {
      throw new Error('The Laso staging transport only accepts unpaid preflight and status requests.');
    }
    return fetchFn(url.href, { method: 'GET', headers: request.headers, signal: request.signal,
      redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
  };
}

// An independent host supplies verified owner sessions and eligibility, scoped
// transactional storage and the existing Solana adapters. The relay does not
// import this router. Keep it read/quote only even if the host has live adapters.
export function createCardStagingPreflight(options = {}) {
  if (options.enabled !== true || options.origin !== STAGING_ORIGIN) return unavailable;
  const { fetchFn, chainRecovery, reloadable, reloadableReadFetch, reloadableMockFetch, ...config } = options;
  const readChainPayment = chainRecovery === true ? createCardChainRecovery({ rpc: config.rpc }) : undefined;
  if (reloadableMockFetch !== undefined && typeof reloadableMockFetch !== 'function') {
    throw new Error('Reloadable staging requires an explicit mock issuer function.');
  }
  const reloadableStage = reloadable === true && typeof reloadableReadFetch === 'function'
    ? { fetchFn: lasoPreflightFetch(reloadableReadFetch, { reloadable: true }), mockFetch: reloadableMockFetch }
    : undefined;
  const handle = createCardUsdcPilot({ ...config, fetchFn: lasoPreflightFetch(fetchFn), readChainPayment, reloadableStage });
  return request => {
    const url = new URL(request.url);
    if (url.origin !== STAGING_ORIGIN || SUBMIT.test(url.pathname)) return unavailable();
    return handle(request);
  };
}
