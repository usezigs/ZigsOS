// Pure model for Zigs Earn: live market formatting, ZEC deposit validation,
// and per-wallet local position receipts (zero external keys or custody).

const ZEC_MAINNET_UA = /^u1[02-9ac-hj-np-z]{60,400}$/;
const ZEC_MAINNET_T = /^t[13][1-9A-HJ-NP-Za-km-z]{33}$/;
const ZEC_TESTNET = /^(?:utest1[02-9ac-hj-np-z]{60,400}|tm[1-9A-HJ-NP-Za-km-z]{33})$/;
const POSITIONS_PREFIX = "zigs.earn.positions.";
const MAX_POSITIONS = 24;

export const EARN_STATUS_LABELS = {
  pending_approval: "Pending FROST approval",
  deposited: "Earning on RHEA",
  withdrawing: "Withdrawing to shielded ZEC",
  settled: "Withdrawn",
};

export function isValidZecDepositAddress(addr, network = "mainnet") {
  if (typeof addr !== "string") return false;
  const clean = addr.trim();
  if (network === "testnet") return ZEC_TESTNET.test(clean);
  return ZEC_MAINNET_UA.test(clean) || ZEC_MAINNET_T.test(clean);
}

export function validateEarnDeposit({ address, amount, balanceZec, network = "mainnet" }) {
  const cleanAddr = typeof address === "string" ? address.trim() : "";
  if (!cleanAddr) return { ok: false, error: "Paste your RHEA ZcashFi ZEC deposit address." };
  if (!isValidZecDepositAddress(cleanAddr, network)) {
    return { ok: false, error: "Enter a valid Zcash deposit address (u1… or t1…)." };
  }
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) {
    return { ok: false, error: "Enter a ZEC amount greater than zero." };
  }
  if (balanceZec != null && num > balanceZec) {
    return { ok: false, error: "Amount exceeds your available shielded ZEC balance." };
  }
  return { ok: true, address: cleanAddr, amountZec: num };
}

export function estimateYearlyZec(amountZec, supplyApyPct) {
  const amt = Number(amountZec);
  const apy = Number(supplyApyPct);
  if (!Number.isFinite(amt) || amt <= 0 || !Number.isFinite(apy) || apy < 0) return null;
  return Math.round(amt * (apy / 100) * 1e6) / 1e6;
}

export function formatApy(pct) {
  if (typeof pct !== "number" || !Number.isFinite(pct)) return "Live rate —";
  if (pct > 0 && pct < 0.01) return "<0.01% APY";
  return pct.toFixed(2) + "% APY";
}

export function formatZecTvl(zec) {
  if (typeof zec !== "number" || !Number.isFinite(zec)) return "—";
  return zec.toLocaleString("en-US", { maximumFractionDigits: 1 }) + " ZEC";
}

export function fallbackEarnMarkets() {
  return {
    updatedAt: null,
    markets: [
      {
        id: "rhea-zec",
        phase: 1,
        status: "degraded",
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
        live: false,
        metrics: null,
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

export async function fetchEarnMarkets(fetchImpl = fetch) {
  try {
    const res = await fetchImpl("/earn/markets", { headers: { accept: "application/json" } });
    if (!res.ok) return fallbackEarnMarkets();
    const data = await res.json();
    if (!Array.isArray(data?.markets)) return fallbackEarnMarkets();
    return data;
  } catch {
    return fallbackEarnMarkets();
  }
}

function posKey(gid) {
  return POSITIONS_PREFIX + (gid || "default");
}

export function loadEarnPositions(gid, storage = globalThis.localStorage) {
  if (!storage) return [];
  try {
    const raw = JSON.parse(storage.getItem(posKey(gid)) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveEarnPosition(gid, position, storage = globalThis.localStorage) {
  if (!storage) return [];
  const next = [position, ...loadEarnPositions(gid, storage)].slice(0, MAX_POSITIONS);
  try { storage.setItem(posKey(gid), JSON.stringify(next)); } catch {}
  return next;
}

export function updateEarnPositionStatus(gid, id, status, storage = globalThis.localStorage) {
  if (!storage) return [];
  const next = loadEarnPositions(gid, storage).map((p) => (
    p.id === id ? { ...p, status, updatedAt: Date.now() } : p
  ));
  try { storage.setItem(posKey(gid), JSON.stringify(next)); } catch {}
  return next;
}

export function removeEarnPosition(gid, id, storage = globalThis.localStorage) {
  if (!storage) return [];
  const next = loadEarnPositions(gid, storage).filter((p) => p.id !== id);
  try { storage.setItem(posKey(gid), JSON.stringify(next)); } catch {}
  return next;
}
