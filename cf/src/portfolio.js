// Fixed server-side market requests. No wallet data or caller headers go upstream.
// Kraken public USD quotes need no key. A configured CoinGecko key selects that feed.
const IDS = { zec: "zcash", sol: "solana", usdc: "usd-coin" };
const CACHE_MS = 60_000;
const validPrice = (p, at, now) => typeof p?.usd === "number" && Number.isFinite(p.usd)
  && p.usd > 0 && Number.isFinite(at) && at <= now + 10_000 && now - at <= 300_000;
function marketPrices(data, now) {
  const prices = {};
  for (const [asset, id] of Object.entries(IDS)) {
    const p = data[id], at = p?.last_updated_at * 1000;
    if (validPrice(p, at, now)) prices[asset] = { usd: p.usd, at };
  }
  return prices;
}

function midpoint(ticker) {
  const ask = Number(ticker?.a?.[0]), bid = Number(ticker?.b?.[0]);
  return Number.isFinite(ask) && bid > 0 && ask >= bid
    ? ask / 2 + bid / 2 : null;
}

// Current bid/ask midpoint, observed at retrieval time; not a last-trade timestamp.
function krakenPrices(data, at) {
  if (!Array.isArray(data?.error) || data.error.length || !data.result) return {};
  const prices = {};
  for (const [asset, pair] of Object.entries({ zec: "XZECZUSD", sol: "SOLUSD", usdc: "USDCUSD" })) {
    const usd = midpoint(data.result[pair]);
    if (usd !== null) prices[asset] = { usd, at };
  }
  return prices;
}

function marketFeed(env) {
  const pro = env.COINGECKO_PRO_API_KEY, key = pro || env.COINGECKO_DEMO_API_KEY;
  if (!key) return {
    url: new URL("https://api.kraken.com/0/public/Ticker?pair=ZECUSD,SOLUSD,USDCUSD"),
    headers: {}, source: "kraken", parse: krakenPrices };
  const url = new URL("/api/v3/simple/price",
    pro ? "https://pro-api.coingecko.com" : "https://api.coingecko.com");
  url.search = new URLSearchParams({ ids: Object.values(IDS).join(","), vs_currencies: "usd",
    include_last_updated_at: "true", precision: "full" }).toString();
  return { url, headers: { [pro ? "x-cg-pro-api-key" : "x-cg-demo-api-key"]: key },
    source: "coingecko", parse: marketPrices };
}

/** Per-isolate cache and in-flight deduplication; failures back off rather than hitting upstream
 * on every wallet redraw. The factory also permits deterministic upstream tests. */
export function createPortfolioPriceRoute({ fetcher = fetch, now = () => Date.now() } = {}) {
  let cached = null, expires = 0, pending = null;
  async function load(env) {
    const { url, headers, source, parse } = marketFeed(env);
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetcher(url, { signal: controller.signal,
        headers });
      if (!response.ok) throw new Error("Upstream prices unavailable");
      const data = await response.json();
      const prices = parse(data, now());
      if (!Object.keys(prices).length) throw new Error("Stale prices");
      return { status: 200, body: { source, prices } };
    } catch { return { status: 502, body: { error: "prices_unavailable" } }; }
    finally { clearTimeout(timer); }
  }
  return async (req, env) => {
    if (req.method !== "GET") return new Response("Use GET.\n", { status: 405,
      headers: { Allow: "GET" } });
    if (!cached || now() >= expires) {
      pending ??= load(env);
      cached = await pending;
      expires = now() + CACHE_MS; pending = null;
    }
    return Response.json(cached.body, { status: cached.status,
      headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  };
}
export const portfolioPrices = createPortfolioPriceRoute();
