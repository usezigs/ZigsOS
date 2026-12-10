import assert from "node:assert/strict";
import { earnMarkets, parseRheaZecAsset, resetEarnCache } from "../src/earn-rhea.js";

const sampleAsset = {
  token_id: "zec.omft.near",
  supply_apr: "0.0185",
  borrow_apr: "0.042",
  supplied: { balance: "4410750000000000000000" },
  borrowed: { balance: "229820000000000000000" },
  config: { volatility_ratio: 7000, can_deposit: true, can_withdraw: true, extra_decimals: 10 },
};

const parsed = parseRheaZecAsset(sampleAsset);
assert.equal(parsed.supplyApyPct, 1.85);
assert.equal(parsed.borrowAprPct, 4.2);
assert.equal(parsed.suppliedZec, 4410.75);
assert.equal(parsed.maxLtvPct, 70);
assert.equal(parsed.canDeposit, true);

resetEarnCache();
const encoded = Array.from(new TextEncoder().encode(JSON.stringify(sampleAsset)));
const mockFetch = async () => new Response(JSON.stringify({ result: { result: encoded } }), {
  status: 200,
  headers: { "content-type": "application/json" },
});

const res = await earnMarkets(new Request("https://app.zigs.app/earn/markets"), {}, {
  fetch: mockFetch,
  now: 1000,
});
assert.equal(res.status, 200);
const body = await res.json();
assert.equal(body.markets.length, 3);
assert.equal(body.markets[0].id, "zigs-zec-yield");
assert.equal(body.markets[0].status, "live");
assert.equal(body.markets[0].metrics.supplyApyPct, 1.85);
assert.equal(body.markets[1].id, "zigs-zec-credit");
assert.equal(body.markets[2].id, "zigs-zec-composable");

const bad = await earnMarkets(new Request("https://app.zigs.app/earn/markets", { method: "POST" }));
assert.equal(bad.status, 405);

console.log("cf/test/earn-rhea.mjs passed");
