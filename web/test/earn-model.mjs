import assert from "node:assert/strict";
import {
  buildProjectionPaths,
  computeCreditHealth,
  earnHeadline,
  estimateYieldZec,
  formatProjection,
  formatApy,
  formatCompactUsd,
  formatSolTvl,
  formatUsd,
  formatZecTvl,
  healthGaugeOffset,
  isQuantizedSolBucket,
  isQuantizedUsdBucket,
  isValidZecDepositAddress,
  linkEarnProposal,
  loadEarnPositions,
  matchesEarnTerms,
  marketFresh,
  readEarnMarkets,
  projectionSeries,
  removeEarnPosition,
  requestVaultRoute,
  saveEarnPosition,
  updateEarnPositionStatus,
  validateBoundVaultRoute,
  validateEarnDeposit,
  validateSolVaultRoute,
} from "../earn-model.js";

const SAMPLE_UA = "u1ddnjsdcpm36r6aq79n3s68shjweksnmwtdltrh046s8m6xcws9ygyawalxx8n6hg6vegk0wh8zjnafxgh6msppjsljvyt0ynece3lvm0";
const SAMPLE_T = "t1K2x455555555555555555555555555555";

assert.equal(isValidZecDepositAddress(SAMPLE_UA, "mainnet"), true);
assert.equal(isValidZecDepositAddress(SAMPLE_T, "mainnet"), true);
assert.equal(isValidZecDepositAddress("not-an-address", "mainnet"), false);

assert.equal(validateEarnDeposit({ address: "", amount: "1", balanceZec: 5 }).ok, false);
assert.equal(validateEarnDeposit({ address: SAMPLE_UA, amount: "0", balanceZec: 5 }).ok, false);
assert.equal(validateEarnDeposit({ address: SAMPLE_UA, amount: "6", balanceZec: 5 }).ok, false);
const good = validateEarnDeposit({ address: SAMPLE_UA, amount: "1.5", balanceZec: 5 });
assert.equal(good.ok, true);
assert.equal(good.amountZec, 1.5);

assert.equal(estimateYieldZec(100, 2, 365), 2);
assert.equal(estimateYieldZec(100, 6.8, 365), 6.8);
assert.equal(estimateYieldZec(0, 2, 365), null);
assert.equal(estimateYieldZec(10, null), null);
assert.equal(estimateYieldZec(10, -10), -1);
assert.equal(formatProjection(-1, "SOL", true), "−1.000000 SOL");
assert.equal(formatProjection(-0.001, "USDC", true), ">−$0.01");
const downside = buildProjectionPaths(projectionSeries(10, -10));
assert.ok(downside.endY > downside.coords[0][1] && downside.endY <= 132);
const fractional = projectionSeries(0.00001, 2, 365);
assert.equal(fractional[0].total, 0.00001);
assert.equal(fractional.at(-1).earned, estimateYieldZec(0.00001, 2));
assert.equal(formatProjection(fractional.at(-1).earned, "ZEC", true), "<0.000001 ZEC");
assert.equal(formatProjection(0.002, "USDC", true), "<$0.01");
assert.equal(formatProjection(0.25, "SOL", true), "+0.250000 SOL");
assert.equal(formatProjection(null, "ZEC"), "—");
assert.equal(formatApy(1.85), "1.85%");
assert.equal(formatApy(0.002), "<0.01%");
assert.equal(formatApy(-0.002), ">−0.01%");
assert.equal(formatApy(null), "—");
const solMarket = { id: "zigs-sol-yield", live: true, metrics: { defaultApyPct: 6.52 } };
assert.deepEqual(earnHeadline(solMarket), { rate: "6.52%", badge: "Example" });
solMarket.metrics.strategies = [{ estApyPct: 6.52, rateFromFeed: true }];
assert.equal(earnHeadline(solMarket).badge, "Estimate");
const now = Date.now();
assert.equal(marketFresh({ updatedAt: new Date(now - 119999).toISOString() }, now), true);
for (const updatedAt of [null, "bad", new Date(now + 1).toISOString(), new Date(now - 120000).toISOString()]) {
  assert.equal(marketFresh({ updatedAt }, now), false);
}
assert.equal(readEarnMarkets({ markets: [] }), null);
for (const rate of [-100, true, "2", [], null]) {
  const malformed = readEarnMarkets({ markets: [
    { id: "zigs-zec-yield", live: true, metrics: { supplyApyPct: rate } },
    { id: "zigs-zec-credit", live: true, metrics: { borrowAprPct: rate } },
  ] });
  for (const market of malformed.markets.slice(0, 2)) {
    assert.equal(earnHeadline(market).badge, "Unavailable");
  }
}
const partial = readEarnMarkets({ markets: [{ ...solMarket, live: false }] });
assert.equal(earnHeadline(partial.markets[3]).badge, "Example");
assert.equal(earnHeadline(partial.markets[0]).badge, "Unavailable");
assert.equal(earnHeadline({ id: "zigs-zec-credit", live: true }).badge, "Unavailable");
assert.equal(formatZecTvl(4410.75), "4,410.8 ZEC");

const series = projectionSeries(25, 2.5, 365, 12);
assert.equal(series.length, 13);
const paths = buildProjectionPaths(series);
assert.ok(paths.line.startsWith("M"));
assert.ok(paths.area.endsWith("Z"));
assert.deepEqual(paths.coords.at(-1), [paths.endX, paths.endY]);
const flat = buildProjectionPaths(projectionSeries(25, 0, 365, 12));
assert.ok(flat.coords.every(([, y]) => y === flat.endY), "Zero growth stays flat");

const credit = computeCreditHealth({
  collateralZec: 25,
  zecPriceUsd: 50,
  ltvPct: 40,
  liquidationLtvPct: 71.4,
  borrowAprPct: 8.5,
});
assert.equal(credit.collateralUsd, 1250);
assert.equal(computeCreditHealth({ collateralZec: 2, zecPriceUsd: 0.5 }).collateralUsd, 1);
assert.equal(credit.borrowUsdc, 500);
assert.equal(credit.status, "safe");
assert.ok(credit.healthFactor > 1.7);
assert.equal(formatUsd(1250), "$1,250.00");
assert.ok(healthGaugeOffset(2.0) < healthGaugeOffset(1.2));

const store = new Map();
const storage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, v),
};

const context = { id: "quote", gid: "wallet", createdAt: 123, amountZec: 0.25, address: SAMPLE_UA };
const payee = { to: SAMPLE_UA, amount: 25000000 };
const prep = { gid: context.gid, payees: [payee] };
saveEarnPosition(context.gid, {
  id: context.id, asset: "zec", createdAt: context.createdAt,
  amountZec: context.amountZec, depositAddress: SAMPLE_UA, status: "draft",
}, storage);
for (const changed of [
  { gid: "other" }, { payees: [] }, { payees: [payee, payee] },
  { payees: [{ ...payee, amount: payee.amount + 1 }] },
  { payees: [{ ...payee, to: SAMPLE_UA.slice(0, 10) + "a" + SAMPLE_UA.slice(11) }] },
  { payees: [{ ...payee, memo: "changed" }] },
]) {
  assert.equal(linkEarnProposal(context, { ...prep, ...changed }, "wrong", "tx", storage), false);
}
assert.equal(loadEarnPositions(context.gid, storage)[0].proposalId, undefined);
assert.equal(linkEarnProposal(context, prep, "accepted", "tx", storage), true);
assert.equal(linkEarnProposal(context, prep, "other", "tx", storage), false);
const [linked] = loadEarnPositions(context.gid, storage);
assert.equal(linked.proposalId, "accepted");
assert.equal(matchesEarnTerms(linked, { recipients: [payee] }, "tx"), true);
assert.equal(matchesEarnTerms(linked, { recipients: [payee] }, "other"), false);
assert.equal(matchesEarnTerms(linked, { recipients: [{ ...payee, amount: 5 }] }, "tx"), false);
assert.equal(matchesEarnTerms(linked, null, "tx"), false);
assert.equal(JSON.stringify(linked).includes(SAMPLE_UA), false);

saveEarnPosition("gid1", {
  id: "zigs-1",
  amountZec: 1.5,
  depositAddress: SAMPLE_UA,
  status: "pending_approval",
}, storage);
const saved = loadEarnPositions("gid1", storage);
assert.equal(saved.length, 1);
assert.equal(saved[0].depositAddress.includes("…"), true);
assert.equal(saved[0].depositAddress, SAMPLE_UA.slice(0, 8) + "…" + SAMPLE_UA.slice(-6));
assert.equal(store.has("zigs.vault.earn.gid1"), true);
updateEarnPositionStatus("gid1", "zigs-1", "deposited", storage);
assert.equal(loadEarnPositions("gid1", storage)[0].status, "deposited");
const duplicate = saveEarnPosition("gid1", { id: "zigs-1", status: "pending_approval" }, storage);
assert.equal(duplicate.length, 1);
assert.equal(duplicate[0].status, "deposited");
const full = { ...storage, setItem() { throw new Error("Storage full"); } };
assert.equal(saveEarnPosition("gid1", { id: "example" }, full), null);
assert.equal(updateEarnPositionStatus("gid1", "zigs-1", "settled", full), null);
assert.equal(removeEarnPosition("gid1", "zigs-1", full), null);
assert.equal(loadEarnPositions("gid1", storage)[0].status, "deposited");
for (const broken of ["{", "{}", "[null]"]) {
  store.set("zigs.vault.earn.partial", broken);
  assert.equal(loadEarnPositions("partial", storage), null);
  assert.equal(saveEarnPosition("partial", { id: "example" }, storage), null);
  assert.equal(store.get("zigs.vault.earn.partial"), broken);
}
for (let i = 0; i < 26; i += 1) {
  saveEarnPosition("gid1", {
    id: "settled-" + i,
    amountZec: 1,
    depositAddress: SAMPLE_T,
    status: "settled",
  }, storage);
}
assert.equal(loadEarnPositions("gid1", storage).some((p) => p.id === "zigs-1"), true);
removeEarnPosition("gid1", "zigs-1", storage);
assert.equal(loadEarnPositions("gid1", storage).some((p) => p.id === "zigs-1"), false);

assert.equal(validateBoundVaultRoute({
  route: null,
  strategyId: "balanced-lp",
  amountZec: 25,
  balanceZec: 50,
}).ok, false);
assert.equal(validateBoundVaultRoute({
  route: {
    verified: true,
    quoteId: "q-123456",
    strategyId: "conservative-lend",
    amountZec: 25,
    depositAddress: SAMPLE_UA,
    expiresAtMs: 5000,
  },
  strategyId: "balanced-lp",
  amountZec: 25,
  balanceZec: 50,
  nowMs: 1000,
}).ok, false);
assert.equal(validateBoundVaultRoute({
  route: {
    verified: true,
    quoteId: "q-123456",
    strategyId: "balanced-lp",
    amountZec: 25,
    depositAddress: SAMPLE_UA,
    expiresAtMs: 500,
  },
  strategyId: "balanced-lp",
  amountZec: 25,
  balanceZec: 50,
  nowMs: 1000,
}).ok, false);
const boundOk = validateBoundVaultRoute({
  route: {
    verified: true,
    quoteId: "q-123456",
    strategyId: "balanced-lp",
    amountZec: 25,
    depositAddress: SAMPLE_UA,
    expiresAtMs: 5000,
  },
  strategyId: "balanced-lp",
  amountZec: 25,
  balanceZec: 50,
  nowMs: 1000,
});
assert.equal(boundOk.ok, true);
assert.equal(boundOk.quoteId, "q-123456");

const blockedRoute = await requestVaultRoute({
  endpoint: "/earn/yield/route",
  strategyId: "zigs-zec-yield",
  amountZec: 25,
  fetchImpl: async () => ({ ok: false, status: 501 }),
});
assert.equal(blockedRoute.ok, false);

const okCreditRoute = await requestVaultRoute({
  endpoint: "/earn/credit/route",
  strategyId: "zigs-zec-credit:private-sol:38",
  amountZec: 25,
  fetchImpl: async () => ({
    ok: true,
    json: async () => ({
      verified: true,
      quoteId: "credit-q1",
      strategyId: "zigs-zec-credit:private-sol:38",
      amountZec: 25,
      depositAddress: SAMPLE_UA,
      expiresAtMs: Date.now() + 60_000,
    }),
  }),
});
assert.equal(okCreditRoute.ok, true);
assert.equal(okCreditRoute.route.quoteId, "credit-q1");

assert.equal(isQuantizedSolBucket(10), true);
assert.equal(isQuantizedSolBucket(13.48), false);
assert.equal(isQuantizedUsdBucket(1000), true);
assert.equal(isQuantizedUsdBucket(1234), false);
assert.equal(formatCompactUsd(12_146_524), "$12.15M");
assert.equal(formatCompactUsd(98_662), "$98.7K");
assert.equal(formatSolTvl(10_416_036.2), "10.42M SOL");
assert.equal(formatSolTvl(642_275.5), "642.3K SOL");
const solOk = validateSolVaultRoute({
  route: {
    verified: true,
    quoteId: "sol-q1",
    strategyId: "sol-basket",
    amountSol: 10,
    depositAddress: "5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm",
    expiresAtMs: 5000,
  },
  strategyId: "sol-basket",
  amountSol: 10,
  balanceSol: 20,
  nowMs: 1000,
});
assert.equal(solOk.ok, true);
const dollars = {
  strategyId: "usd-prime", amountSol: 10, balanceSol: 20, nowMs: 1000,
  route: { strategyId: "usd-prime", verified: true, quoteId: "usd-q1",
    amountSol: 10, depositAddress: solOk.address, expiresAtMs: 5000 },
};
assert.equal(validateSolVaultRoute(dollars).ok, false);
delete dollars.route.amountSol;
dollars.route.amountUsd = 10;
assert.equal(validateSolVaultRoute(dollars).ok, true);
assert.equal(validateSolVaultRoute({
  route: null,
  strategyId: "sol-basket",
  amountSol: 10,
  balanceSol: 20,
}).ok, false);

console.log("web/test/earn-model.mjs passed");
