// Strict outbound HTTP transport for Laso U.S. Prepaid card requests.
// Enforces origin, path, method, header allowlist, no redirects, and no-store caching.
const LASO_ORIGIN = 'https://laso.finance';
const ALLOWED_HEADERS = new Set(['accept', 'authorization', 'sign-in-with-x', 'payment-signature']);

function safeInit(init) {
  if (!init || init.redirect !== 'error') return init;
  return { ...init, redirect: 'manual' };
}

export function createLasoPrepaidFetch(fetchFn = fetch) {
  return async (input, init) => {
    const request = new Request(input, safeInit(init));
    const url = new URL(request.url);
    const isPricing = url.pathname === '/get-pricing' && url.search === '';
    const isAuth = url.pathname === '/auth' && url.search === '';
    const isCardData = url.pathname === '/get-card-data'
      && /^\?card_id=[A-Za-z0-9_-]{1,128}$/.test(url.search);
    const isGetCard = url.pathname === '/get-card'
      && /^\?amount=[0-9]{1,6}(?:\.[0-9]{1,2})?$/.test(url.search);

    const authHeader = request.headers.get('authorization');
    const headersOk = [...request.headers.keys()].every((k) => ALLOWED_HEADERS.has(k))
      && (authHeader === null || (isCardData && /^Bearer [A-Za-z0-9._-]+$/.test(authHeader)))
      && (!request.headers.has('sign-in-with-x') || isAuth)
      && (!request.headers.has('payment-signature') || isGetCard);

    if (request.method !== 'GET' || url.origin !== LASO_ORIGIN || url.username || url.password || url.hash
      || !(isPricing || isAuth || isCardData || isGetCard) || !headersOk) {
      throw new Error('Blocked disallowed outbound Laso prepaid request.');
    }
    const response = await fetchFn(url.href, {
      method: 'GET',
      headers: request.headers,
      signal: request.signal,
      redirect: 'manual',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    });
    if (response.redirected || (response.status >= 300 && response.status < 400)) {
      if (response.body) void response.body.cancel().catch(() => {});
      throw new Error('Blocked outbound Laso redirect.');
    }
    return response;
  };
}
