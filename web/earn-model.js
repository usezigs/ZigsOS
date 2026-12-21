// Pure model for Zigs Earn: white-labeled vault formatting, compounding
// projection geometry, ZEC deposit validation, and local position receipts.

const ZEC_MAINNET_UA = /^u1[02-9ac-hj-np-z]{60,400}$/;
const ZEC_MAINNET_T = /^t[13][1-9A-HJ-NP-Za-km-z]{33}$/;
const ZEC_TESTNET = /^(?:utest1[02-9ac-hj-np-z]{60,400}|tm[1-9A-HJ-NP-Za-km-z]{33})$/;
const POSITIONS_PREFIX = "zigs.vault.earn.";
const MAX_POSITIONS = 24;

export const EARN_HORIZONS = [
  { id: "30d", label: "30D", days: 30 },
  { id: "90d", label: "90D", days: 90 },
  { id: "1y", label: "1Y", days: 365 },
  { id: "3y", label: "3Y", days: 1095 },
];

export const EARN_STATUS_LABELS = {
  pending_approval: "Saved draft · Unverified",
  deposited: "Marked earning on this device",
  withdrawing: "Marked withdrawing on this device",
  settled: "Marked withdrawn on this device",
};

export function isValidZecDepositAddress(addr, network = "mainnet") {
  if (typeof addr !== "string") return false;
  const clean = addr.trim();
  if (network === "testnet") return ZEC_TESTNET.test(clean);
  return ZEC_MAINNET_UA.test(clean) || ZEC_MAINNET_T.test(clean);
}

export function validateEarnDeposit({ address, amount, balanceZec, network = "mainnet" }) {
  const cleanAddr = typeof address === "string" ? address.trim() : "";
  if (!cleanAddr) return { ok: false, error: "Enter a vault deposit address to continue." };
  if (!isValidZecDepositAddress(cleanAddr, network)) {
    return { ok: false, error: "Enter a valid Zcash vault address (u1… or t1…)." };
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

export const SOL_PRIVACY_BUCKETS = [1, 5, 10, 25];
export const USD_PRIVACY_BUCKETS = [100, 500, 1000, 5000];
const SOL_BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isQuantizedSolBucket(amount) {
  return SOL_PRIVACY_BUCKETS.includes(Number(amount));
}

export function isQuantizedUsdBucket(amount) {
  return USD_PRIVACY_BUCKETS.includes(Number(amount));
}

export function formatCompactUsd(usd) {
  if (usd == null || !Number.isFinite(Number(usd))) return "—";
  const n = Number(usd);
  if (n >= 1_000_000) return "$" + (n / 1_000_000).toFixed(2) + "M";
  if (n >= 1_000) return "$" + (n / 1_000).toFixed(1) + "K";
  return "$" + Math.round(n).toLocaleString("en-US");
}

export function isValidSolRouteAddress(address) {
  return typeof address === "string" && SOL_BASE58_RE.test(address.trim());
}

export function formatSolTvl(sol) {
  if (sol == null || !Number.isFinite(Number(sol))) return "—";
  const n = Number(sol);
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(2) + "M SOL";
  if (n >= 1_000) return (n / 1_000).toFixed(1) + "K SOL";
  return n.toLocaleString("en-US", { maximumFractionDigits: 1 }) + " SOL";
}

export function validateSolVaultRoute({
  route,
  strategyId,
  amountSol,
  balanceSol,
  nowMs = Date.now(),
}) {
  if (!route || typeof route !== "object" || route.verified !== true) {
    return {
      ok: false,
      error: "Verified Private Ring staking route required before deploying SOL.",
    };
  }
  if (typeof route.quoteId !== "string" || !route.quoteId.trim()) {
    return { ok: false, error: "The quote is missing its reference. Request a new quote." };
  }
  if (route.strategyId !== strategyId) {
    return { ok: false, error: "Selected staking pool changed; verify a fresh route." };
  }
  if (Number(route.amountZec ?? route.amountSol ?? route.amountUsd) !== Number(amountSol)) {
    return { ok: false, error: "Deposit amount changed; verify a fresh route." };
  }
  const expiresAtMs = Number(route.expiresAtMs);
  if (!Number.isFinite(new Date(expiresAtMs).getTime()) || expiresAtMs <= nowMs) {
    return { ok: false, error: "The quote deadline is invalid or has passed. Request a new quote." };
  }
  if (!isValidSolRouteAddress(route.depositAddress)) {
    return { ok: false, error: "The Solana destination is missing or invalid. Request a new quote." };
  }
  const num = Number(amountSol);
  if (!Number.isFinite(num) || num <= 0) {
    return { ok: false, error: "Enter a positive SOL amount." };
  }
  if (balanceSol != null && num > balanceSol) {
    return { ok: false, error: "Amount exceeds your available Private Solana balance." };
  }
  return {
    ok: true,
    quoteId: route.quoteId.trim(),
    strategyId: route.strategyId,
    address: route.depositAddress.trim(),
    amountSol: num,
    expiresAtMs,
  };
}

export function validateBoundVaultRoute({
  route,
  strategyId,
  amountZec,
  balanceZec,
  network = "mainnet",
  nowMs = Date.now(),
}) {
  if (!route || typeof route !== "object" || route.verified !== true) {
    return {
      ok: false,
      error: "Verified strategy route required before deploying funds.",
    };
  }
  if (typeof route.quoteId !== "string" || !route.quoteId.trim()) {
    return { ok: false, error: "Route quote identifier is missing." };
  }
  if (route.strategyId !== strategyId) {
    return { ok: false, error: "Selected strategy changed; request a fresh vault route." };
  }
  if (Number(route.amountZec) !== Number(amountZec)) {
    return { ok: false, error: "Deposit amount changed; request a fresh vault route." };
  }
  if (!Number.isFinite(Number(route.expiresAtMs)) || Number(route.expiresAtMs) <= nowMs) {
    return { ok: false, error: "Vault route quote expired; request a fresh route." };
  }
  const base = validateEarnDeposit({
    address: route.depositAddress,
    amount: route.amountZec,
    balanceZec,
    network,
  });
  if (!base.ok) return base;
  return {
    ok: true,
    quoteId: route.quoteId.trim(),
    strategyId: route.strategyId,
    address: base.address,
    amountZec: base.amountZec,
    expiresAtMs: Number(route.expiresAtMs),
  };
}

export function estimateYieldZec(amountZec, supplyApyPct, days = 365) {
  const amt = Number(amountZec);
  const apy = Number(supplyApyPct);
  if (!Number.isFinite(amt) || amt <= 0 || !Number.isFinite(apy) || apy < 0) return null;
  if (days === 365) return amt * apy / 100;
  return amt * Math.expm1(Math.log1p(apy / 100) * days / 365);
}

// The summary and scrubber display the same estimated amounts.
export function formatProjection(value, asset, gain = false) {
  if (!Number.isFinite(value)) return "—";
  const minimum = asset === "USDC" ? 0.01 : 0.000001;
  const tiny = value > 0 && value < minimum;
  const shown = tiny ? minimum : value;
  const amount = asset === "USDC" ? formatUsd(shown) : shown.toFixed(6) + " " + asset;
  if (tiny) return "<" + amount;
  return gain && value > 0 ? "+" + amount : amount;
}

export function projectionSeries(amountZec, supplyApyPct, days = 365, steps = 16) {
  const principal = Math.max(0, Number(amountZec) || 0);
  const out = [];
  for (let i = 0; i <= steps; i += 1) {
    const frac = i / steps;
    const d = days * frac;
    const earned = estimateYieldZec(principal, supplyApyPct, d) ?? 0;
    const value = principal + earned;
    out.push({ step: i, frac, day: d, value, total: value, earned });
  }
  return out;
}

export function buildProjectionPaths(series, width = 460, height = 132) {
  const padX = 12;
  const padTop = 16;
  const padBot = 14;
  const innerW = width - padX * 2;
  const innerH = height - padTop - padBot;
  const min = series[0]?.value ?? 0;
  const max = series[series.length - 1]?.value ?? min;
  const span = Math.max(max - min, min * 0.002, 1e-6);
  const coords = series.map((pt) => {
    const x = Math.round((padX + pt.frac * innerW) * 10) / 10;
    const norm = (pt.value - min) / span;
    const y = Math.round((padTop + (1 - norm) * innerH) * 10) / 10;
    return [x, y];
  });
  const line = coords.map(([x, y], i) => (i === 0 ? `M${x} ${y}` : `L${x} ${y}`)).join(" ");
  const last = coords[coords.length - 1] || [padX, height - padBot];
  const first = coords[0] || [padX, height - padBot];
  const area = `${line} L${last[0]} ${height - padBot} L${first[0]} ${height - padBot} Z`;
  return { line, area, coords, endX: last[0], endY: last[1] };
}

// Liquidity and yield can refresh independently. Only a sourced rate earns
// an estimate label. Older responses without provenance stay illustrative.
export function earnHeadline(market) {
  const { id, metrics, live, status } = market;
  const strategy = metrics?.strategies?.[0];
  let pct = metrics?.defaultApyPct;
  let sourced = strategy?.rateFromFeed === true && strategy.estApyPct === pct;
  if (id === "zigs-zec-yield" || id === "zigs-zec-credit") {
    pct = id === "zigs-zec-yield" ? metrics?.supplyApyPct : metrics?.borrowAprPct;
    sourced = live === true;
  }
  const examples = {
    "zigs-sol-yield": 6.52, "zigs-sol-usd": 4.34,
    "zigs-sol-confidential": 6.52, "zigs-zec-composable": 6.8,
  };
  const rate = formatApy(pct ?? examples[id]);
  if (status === "preview") return { rate, badge: "Audit gate" };
  if (rate === "—") return { rate, badge: "Unavailable" };
  return { rate, badge: sourced ? "Estimate" : "Example" };
}

export function formatApy(pct) {
  if (typeof pct !== "number" || !Number.isFinite(pct)) return "—";
  if (pct > 0 && pct < 0.01) return "<0.01%";
  return pct.toFixed(2) + "%";
}

export function formatZecTvl(zec) {
  if (typeof zec !== "number" || !Number.isFinite(zec)) return "—";
  return zec.toLocaleString("en-US", { maximumFractionDigits: 1 }) + " ZEC";
}

export function formatUsd(usd) {
  if (typeof usd !== "number" || !Number.isFinite(usd)) return "—";
  return "$" + usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function computeCreditHealth({
  collateralZec,
  zecPriceUsd = 50,
  ltvPct = 40,
  liquidationLtvPct = 71.4,
  borrowAprPct = 0,
}) {
  const zec = Math.max(0, Number(collateralZec) || 0);
  const price = Number.isFinite(zecPriceUsd) && zecPriceUsd > 0 ? zecPriceUsd : 50;
  const ltv = Math.min(Math.max(1, Number(ltvPct) || 1), 95);
  const liqLtv = Math.max(ltv + 1, Number(liquidationLtvPct) || 71.4);
  const collateralUsd = Math.round(zec * price * 100) / 100;
  const borrowUsdc = Math.round(collateralUsd * (ltv / 100) * 100) / 100;
  const healthFactor = Math.round((liqLtv / ltv) * 100) / 100;
  const liquidationPriceUsd = zec > 0
    ? Math.round((borrowUsdc / (zec * (liqLtv / 100))) * 100) / 100 : 0;
  const yearlyInterestUsd = Math.round(borrowUsdc * ((Number(borrowAprPct) || 0) / 100) * 100) / 100;
  const status = healthFactor >= 1.6 ? "safe" : healthFactor >= 1.25 ? "caution" : "risk";
  return { collateralUsd, borrowUsdc, healthFactor, liquidationPriceUsd, yearlyInterestUsd, status };
}

export function healthGaugeOffset(healthFactor, circumference = 251.3) {
  const clamped = Math.min(Math.max((Number(healthFactor) || 1) - 1, 0), 2) / 2;
  return Math.round(circumference * (1 - clamped) * 10) / 10;
}

export const EARN_OPTION_PROFILES = {
  "zigs-zec-yield": {
    yieldTitle: "Variable Native ZEC Yield",
    yieldNote: "Borrowing demand determines the rate. Withdrawals depend on pool liquidity.",
    riskScore: 2,
    riskLabel: "Low–Moderate Risk",
    riskNote: "Smart-contract & pool utilization risk. High utilization can briefly delay "
      + "instant exits until borrowers repay.",
    privacyTier: "Strong Isolation",
    privacyNote: "Your shielded wallet and spending history stay private; only the isolated "
      + "vault deposit size and rate are observable on-chain.",
  },
  "zigs-zec-credit": {
    yieldTitle: "Borrowing against ZEC",
    yieldNote: "Borrow private dollars against ZEC without selling; interest accrues "
      + "dynamically with pool utilization.",
    riskScore: 3,
    riskLabel: "Moderate Risk",
    riskNote: "Liquidation risk if ZEC price drops below your liquidation threshold, plus "
      + "variable borrow rate & oracle risk.",
    privacyTier: "Isolated Collateral",
    privacyNote: "Each credit line is isolated per position with zero pooled contagion; "
      + "borrowed dollars settle into your private balance or card.",
  },
  "zigs-zec-composable": {
    yieldTitle: "Multi-strategy yield",
    yieldNote: "Higher target returns from automated lending and liquidity-pair fee "
      + "compounding inside an isolated vault.",
    riskScore: 4,
    riskLabel: "Elevated Risk",
    riskNote: "Includes multi-hop smart-contract, 1:1 custody peg, and impermanent-loss "
      + "exposure on paired liquidity pools.",
    privacyTier: "Disposable Sub-Account",
    privacyNote: "Zigs spins up a fresh single-purpose sub-account per deposit and retires "
      + "it on unwind so your main wallet is never linked.",
  },
  "zigs-sol-yield": {
    yieldTitle: "Native SOL Staking",
    yieldNote: "Appreciating liquid-staking balance compounds validator and MEV rewards "
      + "automatically with zero reward-claim transactions.",
    riskScore: 2,
    riskLabel: "Low–Moderate Risk",
    riskNote: "Validator slashing, staking pool smart-contract, and brief secondary-market "
      + "exit-spread risk during extreme volatility.",
    privacyTier: "Ring-Shielded Accrual",
    privacyNote: "Quantized SOL exits your Private Ring via a disposable keypair, converts "
      + "atomically, and re-enters your Private Ring encrypted.",
  },
  "zigs-sol-usd": {
    yieldTitle: "Private Dollar Yield",
    yieldNote: "Overcollateralized USDC vaults compound continuously into an appreciating "
      + "receipt share with zero ongoing reward claims.",
    riskScore: 2,
    riskLabel: "Low–Moderate Risk",
    riskNote: "Borrowing can limit withdrawals. Check available liquidity first.",
    privacyTier: "Ring-Shielded Shares",
    privacyNote: "Quantized USDC deposits via a disposable account and re-enters your Private "
      + "Ring as encrypted vault shares once Private USDC Ring exits activate.",
  },
  "zigs-sol-confidential": {
    yieldTitle: "Encrypted Benchmark",
    yieldNote: "Targets native staking and dollar yield rates directly inside encrypted "
      + "on-chain vaults without exposing plaintext deposit size.",
    riskScore: 3,
    riskLabel: "Audit-Gated Preview",
    riskNote: "Emerging zero-knowledge and MPC vault contracts carry novel cryptography risk; "
      + "Zigs blocks mainnet deposits until formal audits close.",
    privacyTier: "Zero Public Hop",
    privacyNote: "No plaintext conversion step: balance, share count, and accrued yield stay "
      + "encrypted on-chain from entry to exit.",
  },
};

export function fallbackEarnMarkets() {
  return {
    updatedAt: null,
    markets: [
      {
        id: "zigs-zec-yield",
        phase: 1,
        status: "degraded",
        title: "Shielded ZEC Yield",
        subtitle: "Native Zcash Vault",
        asset: "zec",
        assetLabel: "Private ZEC",
        kind: "supply",
        summary: "Earn variable yield on idle private Zcash inside an isolated vault "
          + "with zero bridging and full device approval.",
        privacyNote: "Funds leave your shielded balance through your normal device approval "
          + "rule into an isolated vault—never linked to your Zigs spending history.",
        live: false,
        metrics: null,
      },
      {
        id: "zigs-zec-credit",
        phase: 2,
        status: "degraded",
        title: "Private Dollar Credit",
        subtitle: "ZEC Collateral · Isolated Line",
        asset: "zec",
        assetLabel: "ZEC → Private USD",
        kind: "borrow",
        summary: "Unlock private dollars against your Zcash without selling, ready to "
          + "hold privately or spend on Zigs Cards.",
        privacyNote: "Collateral stays isolated per position with zero pooled contagion.",
        live: false,
        metrics: null,
      },
      {
        id: "zigs-zec-composable",
        phase: 3,
        status: "upcoming",
        title: "Composable Yield Vault",
        subtitle: "Automated Multi-Strategy · Isolated",
        asset: "zec",
        assetLabel: "Private ZEC",
        kind: "vault",
        summary: "Capture higher cross-chain liquidity returns through an automatically "
          + "isolated disposable sub-account.",
        privacyNote: "Each position runs in a disposable sub-account so your main Zigs "
          + "wallet stays completely unlinked.",
        live: false,
        metrics: null,
      },
      {
        id: "zigs-sol-yield",
        phase: 4,
        status: "live",
        title: "Shielded SOL Yield",
        subtitle: "Private Ring Staking · Zero Claim Pings",
        asset: "sol",
        assetLabel: "Private SOL",
        kind: "stake",
        summary: "Earn native Solana staking yield that compounds silently inside your "
          + "Private Ring balance via quantized disposable conversion.",
        privacyNote: "Quantized SOL exits your Private Ring via a disposable account and "
          + "re-enters encrypted as an appreciating staking balance.",
        live: false,
        metrics: null,
      },
      {
        id: "zigs-sol-usd",
        phase: 5,
        status: "live",
        title: "Private Dollar Yield",
        subtitle: "Solana USDC Vaults · Live Exit Liquidity",
        asset: "usdc",
        assetLabel: "Private USDC",
        kind: "vault",
        summary: "Earn variable dollar yield inside overcollateralized USDC vaults with "
          + "live exit-liquidity monitoring and shielded receipt shares.",
        privacyNote: "Quantized USDC deposits via a disposable account and re-enters your "
          + "Private Ring as appreciating vault shares.",
        live: false,
        metrics: null,
      },
      {
        id: "zigs-sol-confidential",
        phase: 6,
        status: "preview",
        title: "Confidential Vaults",
        subtitle: "Encrypted State · Zero Public Hop",
        asset: "sol",
        assetLabel: "Encrypted Vault",
        kind: "confidential",
        summary: "On-chain encrypted yield with zero public conversion hop, locked until "
          + "mainnet cryptographic audits complete.",
        privacyNote: "Deposit size, share count, and yield accrual stay encrypted end-to-end.",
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

// An unreadable list must never be replaced with a new, empty history.
export function loadEarnPositions(gid, storage) {
  try {
    const value = (storage ?? globalThis.localStorage).getItem(posKey(gid));
    const notes = JSON.parse(value ?? "[]");
    if (!Array.isArray(notes) || !notes.every(note => typeof note?.id === "string")) return null;
    return notes;
  } catch {
    return null;
  }
}

function writeEarnPositions(gid, notes, storage) {
  try {
    (storage ?? globalThis.localStorage).setItem(posKey(gid), JSON.stringify(notes));
    return notes;
  } catch {
    return null;
  }
}

function maskAddress(addr) {
  if (typeof addr !== "string" || addr.length < 16) return "vault";
  return addr.slice(0, 8) + "…" + addr.slice(-6);
}

export function saveEarnPosition(gid, position, storage) {
  const notes = loadEarnPositions(gid, storage);
  if (!notes || typeof position?.id !== "string") return null;
  if (notes.some(note => note.id === position.id)) return notes;
  const clean = {
    ...position,
    depositAddress: maskAddress(position.depositAddress),
  };
  const all = [clean, ...notes];
  const active = all.filter((p) => p.status !== "settled");
  const settled = all.filter((p) => p.status === "settled").slice(0, MAX_POSITIONS);
  const next = [...active, ...settled];
  return writeEarnPositions(gid, next, storage);
}

export function updateEarnPositionStatus(gid, id, status, storage) {
  const notes = loadEarnPositions(gid, storage);
  if (!notes) return null;
  const next = notes.map((p) => (
    p.id === id ? { ...p, status, updatedAt: Date.now() } : p
  ));
  return writeEarnPositions(gid, next, storage);
}

export function removeEarnPosition(gid, id, storage) {
  const notes = loadEarnPositions(gid, storage);
  if (!notes) return null;
  const next = notes.filter((p) => p.id !== id);
  return writeEarnPositions(gid, next, storage);
}

export async function requestVaultRoute({
  endpoint,
  strategyId,
  amountZec,
  network = "mainnet",
  extra = {},
  fetchImpl = globalThis.fetch,
}) {
  if (typeof fetchImpl !== "function") {
    return { ok: false, error: "Could not verify an isolated vault route." };
  }
  try {
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ strategyId, amountZec, network, ...extra }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: "Verified vault routing is not enabled on this deployment yet. "
          + "Zigs blocks unverified transfers so funds cannot leave without a bound position.",
      };
    }
    const route = await res.json();
    const check = validateBoundVaultRoute({
      route,
      strategyId,
      amountZec,
      balanceZec: null,
      network,
    });
    return check.ok ? { ok: true, route } : { ok: false, error: check.error };
  } catch {
    return {
      ok: false,
      error: "Could not verify an isolated vault route. Unverified transfers are blocked.",
    };
  }
}

export async function requestSolRoute({
  strategyId,
  amountSol,
  network = "mainnet",
  fetchImpl = globalThis.fetch,
}) {
  if (typeof fetchImpl !== "function") {
    return { ok: false, error: "Could not verify a Private Ring staking route." };
  }
  try {
    const res = await fetchImpl("/earn/sol/route", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        strategyId,
        amountSol,
        quantized: isQuantizedSolBucket(amountSol),
        network,
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: "Verified Private Ring staking routing is not enabled on this deployment yet. "
          + "Zigs blocks unverified SOL transfers so funds cannot leave without a bound route.",
      };
    }
    const route = await res.json();
    const check = validateSolVaultRoute({
      route,
      strategyId,
      amountSol,
      balanceSol: null,
    });
    return check.ok ? { ok: true, route } : { ok: false, error: check.error };
  } catch {
    return {
      ok: false,
      error: "Could not verify a Private Ring staking route. Unverified transfers are blocked.",
    };
  }
}

export async function requestSolUsdRoute({
  strategyId,
  amountUsd,
  network = "mainnet",
  fetchImpl = globalThis.fetch,
}) {
  if (typeof fetchImpl !== "function") {
    return { ok: false, error: "Could not verify a Private Dollar vault route." };
  }
  try {
    const res = await fetchImpl("/earn/sol-usd/route", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        strategyId,
        amountUsd,
        quantized: isQuantizedUsdBucket(amountUsd),
        network,
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: "Verified Private USDC Ring routing unlocks automatically once staging "
          + "verification completes. Unverified transfers remain blocked.",
      };
    }
    const route = await res.json();
    const check = validateSolVaultRoute({
      route,
      strategyId,
      amountSol: amountUsd,
      balanceSol: null,
    });
    return check.ok ? { ok: true, route } : { ok: false, error: check.error };
  } catch {
    return {
      ok: false,
      error: "Could not verify a Private Dollar vault route. Unverified transfers are blocked.",
    };
  }
}

export function requestComposableRoute({
  strategyId,
  amountZec,
  network = "mainnet",
  fetchImpl = globalThis.fetch,
}) {
  return requestVaultRoute({
    endpoint: "/earn/composable/route",
    strategyId,
    amountZec,
    network,
    fetchImpl,
  });
}
