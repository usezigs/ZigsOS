import assert from "node:assert/strict";
import {
  estimateYearlyZec,
  formatApy,
  formatZecTvl,
  isValidZecDepositAddress,
  loadEarnPositions,
  removeEarnPosition,
  saveEarnPosition,
  updateEarnPositionStatus,
  validateEarnDeposit,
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

assert.equal(estimateYearlyZec(100, 2), 2);
assert.equal(estimateYearlyZec(0, 2), null);
assert.equal(formatApy(1.85), "1.85% APY");
assert.equal(formatApy(0.002), "<0.01% APY");
assert.equal(formatApy(null), "Live rate —");
assert.equal(formatZecTvl(4410.75), "4,410.8 ZEC");

const store = new Map();
const storage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, v),
};

saveEarnPosition("gid1", { id: "rhea-1", amountZec: 1.5, status: "pending_approval" }, storage);
assert.equal(loadEarnPositions("gid1", storage).length, 1);
updateEarnPositionStatus("gid1", "rhea-1", "deposited", storage);
assert.equal(loadEarnPositions("gid1", storage)[0].status, "deposited");
removeEarnPosition("gid1", "rhea-1", storage);
assert.equal(loadEarnPositions("gid1", storage).length, 0);

console.log("web/test/earn-model.mjs passed");
