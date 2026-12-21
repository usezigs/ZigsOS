// Live read-only query for Zigs Private Dollar Credit (isolated ZEC -> Solana USDC
// market on NEAR mainnet). Zero user headers or credentials sent upstream.

import { marketNumber } from "./earn-numbers.js";

const CREDIT_CONTRACT = "izec-isolusdc.v1.tmplr.near";
const ZEC_SCALE = 1e8;
const USDC_SCALE = 1e6;
const RPC_TIMEOUT_MS = 6_000;

function decodeBytes(bytes) {
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bytes)));
}

function toRatioPct(mcr) {
  const num = marketNumber(mcr);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round((100 / num) * 10) / 10;
}

function toUnits(raw, scale) {
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) return null;
  const val = Number(BigInt(raw)) / scale;
  return Number.isFinite(val) ? Math.round(val * 100) / 100 : null;
}

export function parseCreditMarket(config, snapshot) {
  if (!config || !snapshot) return null;
  const apr = marketNumber(snapshot.interest_rate);
  const depositedUsdc = toUnits(snapshot.borrow_asset_deposited_active, USDC_SCALE);
  const borrowedUsdc = toUnits(snapshot.borrow_asset_borrowed, USDC_SCALE);
  const availableUsdc = depositedUsdc != null && borrowedUsdc != null
    ? Math.max(0, Math.round((depositedUsdc - borrowedUsdc) * 100) / 100) : null;
  const collateralZec = toUnits(snapshot.collateral_asset_deposited, ZEC_SCALE);
  return {
    borrowAprPct: Number.isFinite(apr) ? Math.round(apr * 10_000) / 100 : null,
    maxLtvPct: toRatioPct(config.borrow_mcr_maintenance),
    liquidationLtvPct: toRatioPct(config.borrow_mcr_liquidation),
    availableUsdc,
    depositedUsdc,
    borrowedUsdc,
    collateralZec,
    originationFeePct: null,
  };
}

async function callView(rpcUrl, methodName, fetchImpl) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), RPC_TIMEOUT_MS);
  try {
    const res = await fetchImpl(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "zigs-credit",
        method: "query",
        params: {
          request_type: "call_function",
          finality: "final",
          account_id: CREDIT_CONTRACT,
          method_name: methodName,
          args_base64: "e30=",
        },
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data?.result?.result)) return null;
    return decodeBytes(data.result.result);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLiveCreditMetrics(rpcs, fetchImpl) {
  for (const url of rpcs) {
    const [config, snapshot] = await Promise.all([
      callView(url, "get_configuration", fetchImpl),
      callView(url, "get_current_snapshot", fetchImpl),
    ]);
    const parsed = parseCreditMarket(config, snapshot);
    if (parsed) return parsed;
  }
  return null;
}
