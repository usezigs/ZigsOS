// Live read-only query for Zigs Composable Yield Vault (Phase 3: 1:1 dMPC ZEC
// supply on Solana mainnet). Zero user headers or credentials sent upstream.

const SOLANA_RPCS = ["https://api.mainnet-beta.solana.com"];
const ZEC_WRAPPED_MINT = "JDt9rRGaieF6aN1cJkXFeUmsy7ZE4yY3CZb8tVMXVroS";
const RPC_TIMEOUT_MS = 6_000;

export const COMPOSABLE_STRATEGIES = [
  {
    id: "conservative-lend",
    label: "Conservative Lending",
    estApyPct: 4.2,
    riskLevel: "low",
    summary: "Single-asset ZEC lending pool with minimal impermanent loss.",
  },
  {
    id: "balanced-lp",
    label: "Balanced Liquidity",
    estApyPct: 6.8,
    riskLevel: "moderate",
    summary: "Diversified ZEC liquidity vault with automated fee compounding.",
  },
  {
    id: "zec-btc-pair",
    label: "ZEC / BTC Pair",
    estApyPct: 9.8,
    riskLevel: "elevated",
    summary: "Concentrated ZEC/BTC pool capturing higher swap fees & incentives.",
  },
];

export function parseComposableSupply(rpcJson) {
  const ui = Number(rpcJson?.result?.value?.uiAmount);
  if (!Number.isFinite(ui) || ui < 0) return null;
  return {
    backedSupplyZec: Math.round(ui * 100) / 100,
    minApyPct: 4.2,
    maxApyPct: 9.8,
    defaultApyPct: 6.8,
    strategies: COMPOSABLE_STRATEGIES,
  };
}

async function querySolanaSupply(rpcUrl, fetchImpl) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), RPC_TIMEOUT_MS);
  try {
    const res = await fetchImpl(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "zigs-composable",
        method: "getTokenSupply",
        params: [ZEC_WRAPPED_MINT],
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    return parseComposableSupply(await res.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLiveComposableMetrics(fetchImpl, env = {}) {
  const urls = env?.HELIUS_MAINNET_URL
    ? [env.HELIUS_MAINNET_URL, ...SOLANA_RPCS] : SOLANA_RPCS;
  for (const url of urls) {
    const parsed = await querySolanaSupply(url, fetchImpl);
    if (parsed) return parsed;
  }
  return null;
}
