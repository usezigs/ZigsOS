// GET /earn/markets: read-only live Zcash yield market feed for Zigs Earn.
// Queries RHEA Finance's live ZEC lending contract on NEAR mainnet
// (contract.main.burrow.near, zec.omft.near) with zero user headers or
// credentials sent upstream. Cached in memory for 60 seconds.

const NEAR_RPCS = [
  "https://free.rpc.fastnear.com",
  "https://rpc.mainnet.near.org",
];
const BURROW_CONTRACT = "contract.main.burrow.near";
const ZEC_TOKEN_ID = "zec.omft.near";
const ZEC_BASE_DECIMALS = 8;
const RPC_TIMEOUT_MS = 6_000;
const CACHE_TTL_MS = 60_000;

let cached = null;
let cachedAt = 0;

function toBase64(text) {
  return btoa(text);
}

function decodeResultBytes(bytes) {
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bytes)));
}

function toZecNumber(rawBalance, extraDecimals) {
  if (typeof rawBalance !== "string" || !/^\d+$/.test(rawBalance)) return null;
  const decimals = ZEC_BASE_DECIMALS + (Number(extraDecimals) || 0);
  const scale = 10 ** Math.min(decimals, 18);
  const val = Number(BigInt(rawBalance)) / scale;
  return Number.isFinite(val) ? Math.round(val * 100) / 100 : null;
}

export function parseRheaZecAsset(asset) {
  if (!asset || typeof asset !== "object") return null;
  const supplyApr = Number(asset.supply_apr);
  const borrowApr = Number(asset.borrow_apr);
  const extra = asset.config?.extra_decimals ?? 10;
  const suppliedZec = toZecNumber(asset.supplied?.balance, extra);
  const borrowedZec = toZecNumber(asset.borrowed?.balance, extra);
  const util = suppliedZec && suppliedZec > 0 && borrowedZec != null
    ? Math.round((borrowedZec / suppliedZec) * 10_000) / 100 : 0;
  const ltv = Number(asset.config?.volatility_ratio);
  return {
    supplyApyPct: Number.isFinite(supplyApr) ? Math.round(supplyApr * 10_000) / 100 : null,
    borrowAprPct: Number.isFinite(borrowApr) ? Math.round(borrowApr * 10_000) / 100 : null,
    suppliedZec,
    borrowedZec,
    utilizationPct: util,
    maxLtvPct: Number.isFinite(ltv) ? Math.round(ltv / 100) : 70,
    canDeposit: Boolean(asset.config?.can_deposit),
    canWithdraw: Boolean(asset.config?.can_withdraw),
  };
}

async function queryNearRpc(rpcUrl, fetchImpl) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), RPC_TIMEOUT_MS);
  try {
    const res = await fetchImpl(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "zigs-earn",
        method: "query",
        params: {
          request_type: "call_function",
          finality: "final",
          account_id: BURROW_CONTRACT,
          method_name: "get_asset",
          args_base64: toBase64(JSON.stringify({ token_id: ZEC_TOKEN_ID })),
        },
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data?.result?.result)) return null;
    return parseRheaZecAsset(decodeResultBytes(data.result.result));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRheaZec(fetchImpl) {
  for (const url of NEAR_RPCS) {
    const parsed = await queryNearRpc(url, fetchImpl);
    if (parsed) return parsed;
  }
  return null;
}

export function buildEarnPayload(rheaMetrics, nowMs = Date.now()) {
  const live = Boolean(rheaMetrics);
  return {
    updatedAt: new Date(nowMs).toISOString(),
    markets: [
      {
        id: "rhea-zec",
        phase: 1,
        status: live && rheaMetrics.canDeposit ? "live" : "degraded",
        protocol: "RHEA Finance · ZcashFi",
        asset: "zec",
        assetLabel: "Private ZEC",
        rail: "NEAR Confidential Intents · Passkey MCA",
        kind: "supply",
        summary: "Supply native ZEC into an isolated RHEA Multi-Chain Lending Account "
          + "without wrapping or bridging.",
        privacyNote: "Fund from your shielded ZEC balance with 2-of-3 FROST approval. "
          + "The lending contract sees only your isolated MCA deposit, not your Zigs history.",
        launchUrl: "https://x.rhea.finance",
        live,
        metrics: rheaMetrics,
      },
      {
        id: "templar-zec",
        phase: 2,
        status: "upcoming",
        protocol: "Templar Protocol · Zypher",
        asset: "zec",
        assetLabel: "ZEC → Private USDC",
        rail: "NEAR MPC Isolated Market",
        kind: "borrow",
        summary: "Post native ZEC as isolated collateral and borrow USDC directly on "
          + "Solana—ready for Helius Privacy Rings or Zigs Cards.",
        privacyNote: "Collateral stays on Zcash under NEAR MPC; no pooled contagion.",
        launchUrl: "https://example.invalid",
        live: false,
        metrics: null,
      },
      {
        id: "zenrock-zenzec",
        phase: 3,
        status: "upcoming",
        protocol: "Zenrock zenZEC · Loopscale",
        asset: "zec",
        assetLabel: "Composable zenZEC",
        rail: "Solana DeFi · Disposable Sub-Account",
        kind: "vault",
        summary: "Mint 1:1 dMPC-backed zenZEC into a disposable Solana yield sub-account "
          + "for Loopscale and Orca vaults.",
        privacyNote: "Isolated disposable Solana sub-account keeps your main Zigs wallet "
          + "unlinked from public Solana DeFi positions.",
        launchUrl: "https://example.invalid",
        live: false,
        metrics: null,
      },
    ],
  };
}

export function resetEarnCache() {
  cached = null;
  cachedAt = 0;
}

export async function earnMarkets(req, _env, opts = {}) {
  if (req.method !== "GET") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }
  const now = opts.now ?? Date.now();
  const fetchImpl = opts.fetch ?? fetch;
  if (!opts.bypassCache && cached && now - cachedAt < CACHE_TTL_MS) {
    return Response.json(cached, {
      headers: { "cache-control": "public, max-age=60" },
    });
  }
  const metrics = await fetchRheaZec(fetchImpl);
  const payload = buildEarnPayload(metrics, now);
  if (metrics) {
    cached = payload;
    cachedAt = now;
  }
  return Response.json(payload, {
    headers: { "cache-control": metrics ? "public, max-age=60" : "no-store" },
  });
}
