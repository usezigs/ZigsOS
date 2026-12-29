// Actual wallet ceremonies and composer validation, with no funded chain or submissions.
import assert from "node:assert/strict";
import { loadRig } from "./sol-rig.mjs";
import { agreement } from "../sol/ceremony.js";
import { checkSendPayment } from "../sol/propose.js";
import { sendComposer } from "../sol/compose.js";
import { shieldedReceiveInfo } from "../sol/view.js";
import { signingBlock } from "../sol/gate.js";
import { shieldedUsdcUnits, formatUsdcUnits } from "../shielded-assets.js";

const mainUsdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const testUsdc = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
assert.equal(shieldedUsdcUnits(undefined, "mainnet"), null);
assert.equal(shieldedUsdcUnits([], "mainnet"), "0");
assert.equal(shieldedUsdcUnits([{ mint: mainUsdc, amount: "12345678" },
  { mint: mainUsdc, amount: "1" }, { mint: testUsdc, amount: "999" },
  { mint: mainUsdc, amount: "100", spent: true }], "mainnet"), "12345679");
assert.equal(shieldedUsdcUnits([{ mint: mainUsdc, amount: "-1" }], "mainnet"), null);
assert.equal(shieldedUsdcUnits([{ mint: testUsdc, amount: "1000001" }], "devnet"), "1000001");
assert.equal(formatUsdcUnits("9007199254740993"), "9007199254.740993");
assert.equal(formatUsdcUnits("1000000"), "1");
assert.equal(formatUsdcUnits(null), null);

const rig = await loadRig(), { t } = rig;
const gid = await rig.wallet({ name: "Payment checks" });
await t.solLoad(); await t.sol.add();
await rig.waitFor("Solana agreement", () => agreement(t.sol.ctl).state === "agree");
const c = t.sol.ctl;
const { solPortfolioHolding } = await import("../app-sol.js");
await rig.waitFor("Solana session records", () => c.loaded.solsessions);
await t.putSec(gid, 1, { sol: { ...t.sec(gid, 1).sol, proveLocal: true } });
await rig.waitFor("Solana signature checks", () => !signingBlock(c));
const own = agreement(c).done.pdaAddress, recipient = "01".repeat(99);
c.sync = { lamports: "1000000000", balance: "1 SOL" };
assert.equal(solPortfolioHolding("usdc").amount, null);
c.sync.usdcUnits = "125000000"; c.sync.at = Date.now();
assert.equal(solPortfolioHolding("usdc").amount, 125);
c.sync.text = "failed: synthetic disconnect";
assert.equal(solPortfolioHolding("usdc").amount, null);
c.sync.text = "";
assert.equal(shieldedReceiveInfo(c).address, own, "Receive uses the agreed shielded address");
assert.equal(checkSendPayment(c, { recipient, amount: "0.25" }).kind, "pay");
assert.throws(() => checkSendPayment(c, { recipient: "solana-mainnet:" + recipient,
  amount: "0.25" }),
  /network|mainnet|Devnet|Mainnet/);
for (const amount of ["0", "-1", "0.0000000001", "NaN", "1e3"])
  assert.throws(() => checkSendPayment(c, { recipient, amount }), /amount/);

class Element extends globalThis.Node {
  constructor(tag) { super(); Object.assign(this, { tag, kids: [], attrs: {}, style: {}, on: {},
    dataset: {} }); this.classList = { add() {} }; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(k, fn) { this.on[k] = fn; }
  append(...kids) { this.kids.push(...kids); }
}
const build = actions => {
  const previous = globalThis.document;
  globalThis.document = { createElement: tag => new Element(tag), createElementNS: (_,
    tag) => new Element(tag),
    createTextNode: text => ({ text }), documentElement: { dataset: {} } };
  try { return sendComposer(c, actions); } finally { globalThis.document = previous; }
};
const all = (node, predicate) => [predicate(node) ? node : null,
  ...(node.kids || []).flatMap(child => all(child, predicate))].filter(Boolean);
const button = (node, title) => all(node,
  n => n.tag === "button" && n.kids.some(k => k.text === title))[0];
const submit = () => build({}).on.submit({ preventDefault() {} });
for (const [address, amount, error] of [[own, "0.25", /own address/], [recipient, "2", /exceeds/],
  ["bad", "0.25", /address/]]) {
  c.compose = { recipient: address, amount, review: null, error: "", busy: false };
  submit(); assert.equal(c.compose.review, null); assert.match(c.compose.error, error);
}
c.compose = { recipient, amount: "0.25", review: null, error: "", busy: false };
const before = c.sync.lamports; delete c.sync.lamports;
submit(); assert.match(c.compose.error, /sync/); c.sync.lamports = before;
submit(); assert.equal(c.compose.review.amount, 250000000n);
const reviewed = c.compose.review;
c.compose.recipient = "02".repeat(99); c.compose.amount = "0.5";
t.ui.tab = "send";
const proposalId = "c".repeat(20);
let finish, calls = [];
const actions = { propose: async (kind, args) => { calls.push({ kind, args });
  await new Promise(resolve => { finish = resolve; });
  return proposalId; } };
const node = build(actions), request = button(node, "Request approvals");
assert.ok(request, "The recipient review has one explicit approval action");
const pending = request.on.click();
await request.on.click(); assert.equal(calls.length, 1,
  "A double activation never duplicates a proposal");
assert.deepEqual(calls[0], { kind: "pay", args: reviewed.args },
  "Only the reviewed address and amount reach the proposer");
finish(); await pending; assert.equal(c.compose, null);
assert.equal(t.ui.tab, "solana", "A created proposal opens its Solana status");
assert.equal(t.ui.solanaProposal?.id, proposalId,
  "The handoff is scoped to the submitted proposal");
assert.match(t.banner.text, /another signing device.*choose Approvals/);

c.compose = { recipient, amount: "0.25", review: null, error: "", busy: false };
let staleCalls = 0;
submit(); const stale = build({ propose: () => { staleCalls++; } });
c.opened++;
await button(stale, "Request approvals").on.click();
assert.equal(staleCalls, 0, "A view from a closed wallet cannot propose");
assert.equal(c.compose.error, "", "A stale view leaves the current error state unchanged");
globalThis.zigsPrivateSession = { payments: false };
c.compose.review = null;
assert.ok(Object.hasOwn(button(build({}), "Review payment").attrs, "disabled"),
  "Read-only sessions cannot start a payment");
delete globalThis.zigsPrivateSession;
c.docs.solabort[2] = { reason: "Synthetic stop" };
assert.equal(shieldedReceiveInfo(c), null, "A stopped wallet exposes no receive destination");
console.log("Unified payments: shielded balances, network/amount validation, "
  + "review binding, duplicate and read-only checks passed");
process.exit(0);
