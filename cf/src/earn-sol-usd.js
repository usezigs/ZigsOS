// Read-only live Solana Private Dollar (USDC) vault feed for GET /earn/markets.
// Queries public vault APY, TVL, and instant withdrawable liquidity with zero user headers.
import { marketNumber } from "./earn-numbers.js";

const VAULT_API = "https://api.kamino.finance/kvaults/vaults";
const FETCH_TIMEOUT_MS = 6500;

const USD_VAULT_SPECS = [
  {
    address: "HDsayqAsDWy3QvANGqh2yNraqcD8Fnjgh73Mhb3WRS5E",
    id: "usd-prime",
    label: "Core Prime Dollar",
    fallbackApyPct: 4.34,
    riskLevel: "low",
    summary: "Borrowers pay interest in USDC. Shares can lose value.",
  },
  {
    address: "A1USdzqDHmw5oz97AkqAGLxEQZfFjASZFuy4T6Qdvnpo",
    id: "usd-balanced",
    label: "Balanced Dollar Vault",
    fallbackApyPct: 4.85,
    riskLevel: "moderate",
    summary: "Multi-reserve curated USDC vault balancing borrower yield and exit liquidity.",
  },
  {
    address: "DWSXb18xZApz29vnQpgR2m6MynCT7PznaXt7Ut7M7KaP",
    id: "usd-rwa",
    label: "Treasury & Credit Dollar",
    fallbackApyPct: 5.4,
    riskLevel: "moderate",
    summary: "Diversified credit and tokenized-treasury backed USDC yield vault.",
  },
];

function round2(n) {
  return Math.round(n * 100) / 100;
}

export function parseSolUsdVault(spec, m) {
  if (!m || typeof m !== "object") {
    return {
      id: spec.id,
      label: spec.label,
      rateFromFeed: false,
      estApyPct: spec.fallbackApyPct,
      tvlUsd: null,
      availableUsd: null,
      availablePct: null,
      sharePrice: null,
      riskLevel: spec.riskLevel,
      summary: spec.summary,
      live: false,
    };
  }
  const source = ["apy30d", "apy90d", "apyActual"].find(key => {
    const value = marketNumber(m[key]);
    return value != null && value > -1 && value < 1;
  });
  const rawApy = marketNumber(m[source]);
  const rateFromFeed = source != null;
  const apyPct = rateFromFeed ? round2(rawApy * 100) : spec.fallbackApyPct;
  const tvl = marketNumber(m.tokensInvestedUsd);
  const avail = marketNumber(m.tokensAvailableUsd);
  const tvlUsd = tvl != null && tvl >= 0 ? tvl : null;
  const availableUsd = avail != null && avail >= 0 ? avail : null;
  const availablePct = tvlUsd != null && availableUsd != null && tvlUsd + availableUsd > 0
    ? round2((availableUsd / (tvlUsd + availableUsd)) * 100) : null;
  const sp = marketNumber(m.sharePrice);
  return {
    id: spec.id,
    label: spec.label,
    rateFromFeed,
    rateSource: source ?? null,
    estApyPct: apyPct,
    tvlUsd,
    availableUsd,
    availablePct,
    sharePrice: Number.isFinite(sp) && sp > 0 ? round2(sp * 100) / 100 : null,
    riskLevel: spec.riskLevel,
    summary: spec.summary,
    live: rateFromFeed || tvlUsd != null || availableUsd != null,
  };
}

export async function fetchSolUsdMarket(fetchImpl = fetch) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const rows = await Promise.all(USD_VAULT_SPECS.map(async (spec) => {
      try {
        const res = await fetchImpl(`${VAULT_API}/${spec.address}/metrics`, {
          signal: ctrl.signal,
        });
        return parseSolUsdVault(spec, res.ok ? await res.json() : null);
      } catch {
        return parseSolUsdVault(spec, null);
      }
    }));
    const anyLive = rows.some((r) => r.live);
    const totalTvlUsd = rows.reduce((s, r) => s + (r.tvlUsd || 0), 0);
    const totalAvailableUsd = rows.reduce((s, r) => s + (r.availableUsd || 0), 0);
    return {
      live: anyLive,
      defaultApyPct: rows[0].estApyPct,
      totalTvlUsd: rows.every(r => r.tvlUsd != null) ? totalTvlUsd : null,
      totalAvailableUsd: rows.every(r => r.availableUsd != null) ? totalAvailableUsd : null,
      strategies: rows,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function buildSolUsdMarket(metrics) {
  const live = Boolean(metrics?.live);
  const strategies = metrics?.strategies || USD_VAULT_SPECS.map((s) => parseSolUsdVault(s, null));
  return {
    id: "zigs-sol-usd",
    phase: 5,
    status: live ? "live" : "degraded",
    live,
    asset: "usdc",
    title: "Private Dollar Yield",
    tagline: "USDC vault shares can lose value. Withdrawals depend on available cash.",
    privacyNote: "Standard USDC amounts reduce direct links. Timing may still reveal connections.",
    metrics: {
      defaultApyPct: metrics?.defaultApyPct ?? strategies[0].estApyPct,
      totalTvlUsd: metrics?.totalTvlUsd ?? null,
      totalAvailableUsd: metrics?.totalAvailableUsd ?? null,
      strategies,
    },
  };
}
