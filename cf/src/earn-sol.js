// Read-only live Solana shielded staking yield feed for GET /earn/markets.
// Queries public pool APY and TVL metrics with zero user headers or wallet identity.
import { marketNumber } from "./earn-numbers.js";

const APY_URL = "https://extra-api.sanctum.so/v1/apy/inception?lst=INF&lst=JitoSOL&lst=hSOL";
const TVL_URL = "https://extra-api.sanctum.so/v1/tvl/current?lst=INF&lst=JitoSOL&lst=hSOL";
const FETCH_TIMEOUT_MS = 6500;
const LAMPORTS_PER_SOL = 1e9;

const POOL_SPECS = [
  {
    key: "INF",
    id: "sol-basket",
    label: "Multi-Validator Basket",
    fallbackApyPct: 6.52,
    riskLevel: "low",
    summary: "Diversified validator basket that compounds silently inside your private balance.",
  },
  {
    key: "JitoSOL",
    id: "sol-core",
    label: "Core Liquid Stake",
    fallbackApyPct: 6.1,
    riskLevel: "low",
    summary: "Validator earnings include fees from ordering transactions.",
  },
  {
    key: "hSOL",
    id: "sol-zerofee",
    label: "0% validator commission",
    fallbackApyPct: 5.88,
    riskLevel: "low",
    summary: "Network and exit fees still apply.",
  },
];

function round2(n) {
  return Math.round(n * 100) / 100;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

export function parseSolYieldData(apyBody, tvlBody) {
  const apys = apyBody?.apys || {};
  const tvls = tvlBody?.tvls || {};
  let totalTvlSol = 0;
  let anyLive = false;
  const strategies = POOL_SPECS.map((spec) => {
    const rawApy = marketNumber(apys[spec.key]);
    const rawTvl = marketNumber(tvls[spec.key]);
    const hasApy = rawApy != null && rawApy > -1 && rawApy < 1;
    const hasTvl = Number.isFinite(rawTvl) && rawTvl >= 0;
    if (hasApy || hasTvl) anyLive = true;
    const tvlSol = hasTvl ? round1(rawTvl / LAMPORTS_PER_SOL) : null;
    if (tvlSol != null) totalTvlSol += tvlSol;
    return {
      id: spec.id,
      label: spec.label,
      rateFromFeed: hasApy,
      estApyPct: hasApy ? round2(rawApy * 100) : spec.fallbackApyPct,
      tvlSol,
      riskLevel: spec.riskLevel,
      summary: spec.summary,
    };
  });
  return {
    live: anyLive,
    defaultApyPct: strategies[0].estApyPct,
    totalTvlSol: strategies.every(s => s.tvlSol != null) ? round1(totalTvlSol) : null,
    strategies,
  };
}

export async function fetchSolYieldMarket(fetchImpl = fetch) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const read = async url => {
      try {
        const response = await fetchImpl(url, { signal: ctrl.signal });
        return response.ok ? await response.json() : null;
      } catch {
        return null;
      }
    };
    const [apyBody, tvlBody] = await Promise.all([read(APY_URL), read(TVL_URL)]);
    return parseSolYieldData(apyBody, tvlBody);
  } finally {
    clearTimeout(timer);
  }
}

export function buildSolYieldMarket(metrics) {
  const live = Boolean(metrics?.live);
  const strategies = metrics?.strategies || POOL_SPECS.map((s) => ({
    id: s.id,
    label: s.label,
    rateFromFeed: false,
    estApyPct: s.fallbackApyPct,
    tvlSol: null,
    riskLevel: s.riskLevel,
    summary: s.summary,
  }));
  return {
    id: "zigs-sol-yield",
    phase: 4,
    status: live ? "live" : "degraded",
    live,
    asset: "sol",
    title: "Shielded SOL Yield",
    tagline: "Rewards are reinvested. Network and exit fees reduce the return.",
    privacyNote: "Standard SOL amounts reduce direct links. Timing can still reveal connections.",
    metrics: {
      defaultApyPct: metrics?.defaultApyPct ?? strategies[0].estApyPct,
      totalTvlSol: metrics?.totalTvlSol ?? null,
      strategies,
    },
  };
}
