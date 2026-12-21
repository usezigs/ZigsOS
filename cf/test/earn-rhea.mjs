import assert from "node:assert/strict";
import { earnMarkets, parseRheaZecAsset, resetEarnCache } from "../src/earn-rhea.js";
import { parseCreditMarket } from "../src/earn-credit.js";
import { parseComposableSupply } from "../src/earn-composable.js";

import { fetchSolYieldMarket, parseSolYieldData } from "../src/earn-sol.js";
import { parseSolUsdVault } from "../src/earn-sol-usd.js";

// Pool size can refresh even when the APY provider is unavailable.
const partial = parseSolYieldData({ apys: { JitoSOL: 0.061 } }, { tvls: { INF: 1e9 } });
assert.equal(partial.live, true);
assert.equal(partial.totalTvlSol, null);
let reads = 0;
const liquidityOnly = await fetchSolYieldMarket(async () => {
  if (++reads === 1) throw new Error("rate provider unavailable");
  return Response.json({ tvls: { INF: 1e9 } });
});
assert.equal(liquidityOnly.strategies[0].tvlSol, 1);
assert.equal(liquidityOnly.strategies[0].rateFromFeed, false);
assert.deepEqual(partial.strategies.map(s => s.rateFromFeed), [false, true, false]);
const vault = { fallbackApyPct: 4.34 };
assert.equal(parseSolUsdVault(vault, { tokensInvestedUsd: 10 }).rateFromFeed, false);
assert.equal(parseSolUsdVault(vault, { apy30d: 0.0434 }).rateFromFeed, true);
const zero = parseSolUsdVault(vault, { apy30d: "0", tokensInvestedUsd: 100, tokensAvailableUsd: 0 });
assert.equal(zero.availablePct, 0);
assert.equal(zero.estApyPct, 0);
assert.equal(zero.rateSource, "apy30d");
const decline = parseSolUsdVault(vault, { apy30d: "", apy90d: -0.02, tokensAvailableUsd: null });
assert.equal(decline.rateSource, "apy90d");
assert.equal(decline.estApyPct, -2);
assert.equal(decline.availableUsd, null);
assert.equal(decline.availablePct, null);
assert.equal(parseSolUsdVault(vault, { tokensInvestedUsd: 0, tokensAvailableUsd: 5 }).availablePct, 100);
assert.equal(parseSolYieldData({ apys: { INF: 0 } }, {}).strategies[0].rateFromFeed, true);
const unknown = parseRheaZecAsset({ supply_apr: null, borrow_apr: false });
assert.equal(unknown.supplyApyPct, null);
assert.equal(unknown.borrowAprPct, null);
assert.equal(unknown.utilizationPct, null);
assert.equal(unknown.maxLtvPct, null);

const sampleAsset = {
  token_id: "zec.omft.near",
  supply_apr: "0.0185",
  borrow_apr: "0.042",
  supplied: { balance: "4410750000000000000000" },
  borrowed: { balance: "229820000000000000000" },
  config: { volatility_ratio: 7000, can_deposit: true, can_withdraw: true, extra_decimals: 10 },
};

const sampleCreditCfg = {
  borrow_mcr_maintenance: "1.5",
  borrow_mcr_liquidation: "1.4",
};
const sampleCreditSnap = {
  borrow_asset_deposited_active: "250000000000",
  borrow_asset_borrowed: "120000000000",
  collateral_asset_deposited: "5000000000",
  interest_rate: "0.085",
};

const parsed = parseRheaZecAsset(sampleAsset);
assert.equal(parsed.supplyApyPct, 1.85);
assert.equal(parsed.borrowAprPct, 4.2);
assert.equal(parsed.suppliedZec, 4410.75);
assert.equal(parsed.maxLtvPct, 70);
assert.equal(parsed.canDeposit, true);

const parsedCredit = parseCreditMarket(sampleCreditCfg, sampleCreditSnap);
assert.equal(parsedCredit.borrowAprPct, 8.5);
assert.equal(parsedCredit.maxLtvPct, 66.7);
assert.equal(parsedCredit.liquidationLtvPct, 71.4);
assert.equal(parsedCredit.availableUsdc, 130000);
assert.equal(parsedCredit.collateralZec, 50);
const missing = parseCreditMarket({}, { interest_rate: null });
assert.equal(missing.borrowAprPct, null);
assert.equal(missing.maxLtvPct, null);
assert.equal(missing.liquidationLtvPct, null);
assert.equal(missing.originationFeePct, null);
assert.equal(parseCreditMarket({}, { interest_rate: "0" }).borrowAprPct, 0);

const parsedComp = parseComposableSupply({ result: { value: { uiAmount: 494.5043 } } });
assert.equal(parsedComp.backedSupplyZec, 494.5);
assert.equal(parsedComp.strategies.length, 3);

resetEarnCache();
const enc = (obj) => Array.from(new TextEncoder().encode(JSON.stringify(obj)));
const mockFetch = async (url, init) => {
  if (typeof url === "string" && url.includes("apy/inception")) {
    return new Response(JSON.stringify({
      apys: { INF: 0.0652, JitoSOL: 0.061, hSOL: 0.0588 },
    }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (typeof url === "string" && url.includes("tvl/current")) {
    return new Response(JSON.stringify({
      tvls: {
        INF: "2312392791041439",
        JitoSOL: "10416036201379766",
        hSOL: "642275547277320",
      },
    }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (typeof url === "string" && url.includes("kvaults/vaults")) {
    return new Response(JSON.stringify({
      apy30d: "0.0434",
      tokensInvestedUsd: "12146524",
      tokensAvailableUsd: "1450000",
      sharePrice: "1.0694",
    }), { status: 200, headers: { "content-type": "application/json" } });
  }
  const req = JSON.parse(init.body);
  if (req.method === "getTokenSupply") {
    return new Response(JSON.stringify({ result: { value: { uiAmount: 494.5043 } } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  const method = req.params.method_name;
  const payload = method === "get_asset" ? sampleAsset
    : method === "get_configuration" ? sampleCreditCfg : sampleCreditSnap;
  return new Response(JSON.stringify({ result: { result: enc(payload) } }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
};

const res = await earnMarkets(new Request("https://app.zigs.app/earn/markets"), {}, {
  fetch: mockFetch,
  now: 1000,
});
assert.equal(res.status, 200);
const body = await res.json();
assert.equal(body.markets.length, 6);
assert.equal(body.markets[0].id, "zigs-zec-yield");
assert.equal(body.markets[0].status, "live");
assert.equal(body.markets[0].metrics.supplyApyPct, 1.85);
assert.equal(body.markets[1].id, "zigs-zec-credit");
assert.equal(body.markets[1].status, "live");
assert.equal(body.markets[1].metrics.borrowAprPct, 8.5);
assert.equal(body.markets[2].id, "zigs-zec-composable");
assert.equal(body.markets[2].status, "live");
assert.equal(body.markets[2].metrics.backedSupplyZec, 494.5);
assert.equal(body.markets[3].id, "zigs-sol-yield");
assert.equal(body.markets[3].live, true);
assert.equal(body.markets[3].metrics.defaultApyPct, 6.52);
assert.equal(body.markets[3].metrics.strategies.length, 3);
assert.equal(body.markets[4].id, "zigs-sol-usd");
assert.equal(body.markets[4].live, true);
assert.equal(body.markets[4].metrics.defaultApyPct, 4.34);
assert.equal(body.markets[4].metrics.strategies.length, 3);
assert.equal(body.markets[5].id, "zigs-sol-confidential");
assert.equal(body.markets[5].status, "preview");
assert.equal(body.markets[5].metrics.strategies.length, 3);

const bad = await earnMarkets(new Request("https://app.zigs.app/earn/markets", { method: "POST" }));
assert.equal(bad.status, 405);

console.log("cf/test/earn-rhea.mjs passed");
