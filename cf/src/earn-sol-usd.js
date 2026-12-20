// Read-only live Solana Private Dollar (USDC) vault feed for GET /earn/markets.
// Queries public vault APY, TVL, and instant withdrawable liquidity with zero user headers.

const VAULT_API = "https://api.kamino.finance/kvaults/vaults";
const FETCH_TIMEOUT_MS = 6500;

const USD_VAULT_SPECS = [
  {
    address: "HDsayqAsDWy3QvANGqh2yNraqcD8Fnjgh73Mhb3WRS5E",
    id: "usd-prime",
    label: "Core Prime Dollar",
    fallbackApyPct: 4.34,
    riskLevel: "low",
    summary: "Overcollateralized prime USDC lending vault with continuously appreciating shares.",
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
  const rawApy = Number(m.apy30d ?? m.apy90d ?? m.apyActual);
  const rateFromFeed = Number.isFinite(rawApy) && rawApy > 0 && rawApy < 1;
  const apyPct = rateFromFeed ? round2(rawApy * 100) : spec.fallbackApyPct;
  const tvl = Number(m.tokensInvestedUsd);
  const avail = Number(m.tokensAvailableUsd);
  const tvlUsd = Number.isFinite(tvl) && tvl > 0 ? Math.round(tvl) : null;
  const availableUsd = Number.isFinite(avail) && avail >= 0 ? Math.round(avail) : null;
  const availablePct = tvlUsd && availableUsd != null
    ? Math.min(100, round2((availableUsd / (tvlUsd + availableUsd)) * 100)) : null;
  const sp = Number(m.sharePrice);
  return {
    id: spec.id,
    label: spec.label,
    rateFromFeed,
    estApyPct: apyPct,
    tvlUsd,
    availableUsd,
    availablePct,
    sharePrice: Number.isFinite(sp) && sp > 0 ? round2(sp * 100) / 100 : null,
    riskLevel: spec.riskLevel,
    summary: spec.summary,
    live: tvlUsd != null,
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
      totalTvlUsd: anyLive && totalTvlUsd > 0 ? totalTvlUsd : null,
      totalAvailableUsd: anyLive ? totalAvailableUsd : null,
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
    status: "live",
    live,
    asset: "usdc",
    title: "Private Dollar Yield",
    tagline: "Solana USDC vault yield with live exit liquidity and shielded receipt shares",
    privacyNote: "Quantized USDC deposits via a disposable account and re-enters your Private "
      + "Ring as appreciating vault shares; Private USDC Ring exits unlock after staging audit.",
    metrics: {
      defaultApyPct: metrics?.defaultApyPct ?? strategies[0].estApyPct,
      totalTvlUsd: metrics?.totalTvlUsd ?? null,
      totalAvailableUsd: metrics?.totalAvailableUsd ?? null,
      strategies,
    },
  };
}
