// GET /earn/markets: read-only live Zcash yield & credit market feed for Zigs Earn.
// Queries live on-chain ZEC lending & isolated credit liquidity with zero user
// headers or credentials sent upstream. Cached in memory for 60 seconds.
import { fetchLiveCreditMetrics } from "./earn-credit.js";
import { fetchLiveComposableMetrics } from "./earn-composable.js";
import { buildSolYieldMarket, fetchSolYieldMarket } from "./earn-sol.js";
import { buildSolUsdMarket, fetchSolUsdMarket } from "./earn-sol-usd.js";
import { buildConfidentialVaultMarket } from "./earn-confidential.js";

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

async function fetchLiveZecMetrics(fetchImpl) {
  for (const url of NEAR_RPCS) {
    const parsed = await queryNearRpc(url, fetchImpl);
    if (parsed) return parsed;
  }
  return null;
}

export function buildEarnPayload(
  zecMetrics,
  creditMetrics = null,
  composableMetrics = null,
  nowMs = Date.now(),
  extras = {},
) {
  const solMetrics = extras?.solMetrics ?? null;
  const solUsdMetrics = extras?.solUsdMetrics ?? null;
  const liveYield = Boolean(zecMetrics);
  const liveCredit = Boolean(creditMetrics);
  const liveComposable = Boolean(composableMetrics);
  return {
    updatedAt: new Date(nowMs).toISOString(),
    markets: [
      {
        id: "zigs-zec-yield",
        phase: 1,
        status: liveYield && zecMetrics.canDeposit ? "live" : "degraded",
        title: "Shielded ZEC Yield",
        subtitle: "Native Zcash Vault · Instant Exit",
        asset: "zec",
        assetLabel: "Private ZEC",
        kind: "supply",
        summary: "Earn variable yield on idle private Zcash inside an isolated vault "
          + "with zero bridging and full device approval.",
        privacyNote: "Funds leave your shielded balance through your normal device approval "
          + "rule into an isolated vault—never linked to your Zigs spending history.",
        live: liveYield,
        metrics: zecMetrics,
      },
      {
        id: "zigs-zec-credit",
        phase: 2,
        status: liveCredit ? "live" : "degraded",
        title: "Private Dollar Credit",
        subtitle: "ZEC Collateral · Isolated Line",
        asset: "zec",
        assetLabel: "ZEC → Private USD",
        kind: "borrow",
        summary: "Unlock private dollars against your Zcash without selling, ready to "
          + "hold privately or spend on Zigs Cards.",
        privacyNote: "Collateral stays isolated per position with zero pooled contagion.",
        live: liveCredit,
        metrics: creditMetrics,
      },
      {
        id: "zigs-zec-composable",
        phase: 3,
        status: liveComposable ? "live" : "degraded",
        title: "Composable Yield Vault",
        subtitle: "Automated Multi-Strategy · Isolated",
        asset: "zec",
        assetLabel: "Private ZEC",
        kind: "vault",
        summary: "Capture higher cross-chain liquidity returns through an automatically "
          + "isolated disposable sub-account.",
        privacyNote: "Each position runs in a disposable sub-account so your main Zigs "
          + "wallet stays completely unlinked.",
        live: liveComposable,
        metrics: composableMetrics,
      },
      buildSolYieldMarket(solMetrics),
      buildSolUsdMarket(solUsdMetrics),
      buildConfidentialVaultMarket(solMetrics, solUsdMetrics),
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
  const [metrics, creditMetrics, compMetrics, solMetrics, solUsdMetrics] = await Promise.all([
    fetchLiveZecMetrics(fetchImpl),
    fetchLiveCreditMetrics(NEAR_RPCS, fetchImpl),
    fetchLiveComposableMetrics(fetchImpl, _env),
    fetchSolYieldMarket(fetchImpl).catch(() => null),
    fetchSolUsdMarket(fetchImpl).catch(() => null),
  ]);
  const payload = buildEarnPayload(metrics, creditMetrics, compMetrics, now, {
    solMetrics,
    solUsdMetrics,
  });
  const anyLive = Boolean(
    metrics || creditMetrics || compMetrics || solMetrics?.live || solUsdMetrics?.live,
  );
  if (anyLive) {
    cached = payload;
    cachedAt = now;
  }
  return Response.json(payload, {
    headers: { "cache-control": anyLive ? "public, max-age=60" : "no-store" },
  });
}
