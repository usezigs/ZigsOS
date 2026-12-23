// Shared public Solana Receive (Phase 3 step 4): a private wallet exposes its shared group-key
// address behind a Private / Public switch on the SOL and USDC tabs of Receive, defaulting to
// Private, resetting on close, and staying hidden for moved or Tor wallets.
// Run: node web/test/sol-shared-receive.mjs   (Node 26)
import assert from "node:assert/strict";
import { agreement } from "../sol/ceremony.js";
import { base58 } from "../sol/docs.js";
import { publicSolanaRequestUri } from "../private-solana-request.js";
import { MAINNET_USDC_MINT, DEVNET_USDC_MINT } from "../solana-asset-mints.js";
import { loadRig } from "./sol-rig.mjs";

const rig = await loadRig();
const { t, data, waitFor } = rig;
const { closeReceive, receiveDialog } = await import("../app-send.js");
const { react } = await import("../app-loop.js");
const { sharedReceiveInfo } = await import("../app-sol.js");
const path = (gid, rel) => `groups/${gid}/${rel}`;
const haveDones = (gid) => [1, 2, 3].every((i) => data.has(path(gid, "soldone/" + i)));

class Rec extends globalThis.Node {
  constructor(tag) {
    super();
    Object.assign(this, { tag, kids: [], attrs: {}, style: {}, on: {}, dataset: {} });
    this.classList = { add() {} };
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn) { this.on[type] = fn; }
  append(...nodes) { this.kids.push(...nodes); }
}
function drawn(build) {
  const real = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new Rec(tag),
    createElementNS: (_ns, tag) => new Rec(tag),
    createTextNode: (v) => ({ text: v }),
    documentElement: { dataset: {} },
    visibilityState: "hidden",
  };
  try {
    return build();
  } finally {
    globalThis.document = real;
  }
}
const all = (n, pick) => (typeof n !== "object" || n === null ? []
  : [...(pick(n) ? [n] : []), ...(n.kids ?? []).flatMap((k) => all(k, pick))]);
const text = (n) => n?.text ?? (n?.kids ?? []).map(text).join(" ");
const byKey = (tree, key) => all(tree, (n) => n.attrs?.["data-key"] === key)[0];

const gid = await rig.wallet({ name: "Private" });
await t.solLoad();
await t.sol.add();
await waitFor("pool ceremony", () => haveDones(gid), 60000);
await waitFor("shared public controller ready", () => {
  react();
  return !!sharedReceiveInfo("sol");
}, 30000);

const expectedPublic = base58(agreement(t.sol.ctl).done.groupKey);
const expectedPrivate = agreement(t.sol.ctl).done.pdaAddress;
const { sharedSol } = await import("../app-sol.js");
const { payerSeat } = await import("../sol/plain/direct.js");
const { publishedFee } = await import("../sol/fee.js");
const { SESSIONS } = await import("../sol/plain/sessions.js");
const c = sharedSol.ctl;
await waitFor("verified fee seat", () => {
  react();
  try { return !!payerSeat(c) && !c.wait && c.loaded[SESSIONS]; } catch { return false; }
}, 10000);
const seat = payerSeat(c);
const ready = () => {
  const now = Date.now();
  Object.assign(c.balances, {
    receive: { started: now, feeKey: publishedFee(c, seat), rentVerified: true,
      groupKey: agreement(c).done.groupKey, cluster: "devnet" },
    error: "", at: now, next: now + 30000, sol: 0n, usdc: 0n, usdcError: "",
    fees: { [seat]: 3000000n }, nonces: { seat, have: 1, ks: [0] },
  });
};
ready();
assert.deepEqual(sharedReceiveInfo("sol"), {
  address: expectedPublic,
  validUntil: c.balances.next,
  cluster: "devnet",
  network: "Solana Devnet",
});

// SOL tab: defaults to Private, switches to Public and back
t.ui.receive = true;
t.ui.receiveTab = "sol";
let dlg = drawn(() => receiveDialog());
assert.match(text(dlg), /Private SOL address/);
assert.ok(text(dlg).includes(expectedPrivate), "SOL defaults to the private address");
assert.ok(!text(dlg).includes(expectedPublic), "public address is hidden while Private is active");
assert.equal(byKey(dlg, "receive-side-sol-private").attrs["aria-pressed"], "true");
assert.equal(byKey(dlg, "receive-side-sol-public").attrs["aria-pressed"], "false");

const prompt = (asset) => {
  const panel = drawn(() => receiveDialog());
  byKey(panel, "receive-side-" + asset + "-public").on.click();
  const question = drawn(() => receiveDialog());
  assert.match(text(question), /can link this wallet to public activity/);
  assert.match(text(question), /Devnet test tokens only/);
  assert.ok(!text(question).includes(expectedPublic) && !text(question).includes(expectedPrivate));
  assert.equal(byKey(question, "receive-qr-" + asset), undefined);
  assert.equal(all(question, n => n.tag === "textarea" || n.tag === "input").length, 0);
  return byKey(question, "receive-confirm-" + asset + "-public");
};
for (const state of [
  { error: "offline" }, { receive: null }, { nonces: null }, { fees: { [seat]: 0n } },
  { nonces: { seat, have: 0, ks: [] } }, { usdcError: "invalid" }, { usdc: null },
]) {
  ready();
  t.ui.receiveTab = "usdc";
  Object.assign(c.balances, state);
  const panel = drawn(() => receiveDialog());
  const button = byKey(panel, "receive-side-usdc-public");
  assert.ok(button.attrs.disabled !== undefined || button.disabled);
  button.on.click();
  assert.ok(!text(drawn(() => receiveDialog())).includes(expectedPublic));
}
ready();
t.ui.receiveTab = "sol";
const staleConfirm = prompt("sol");
closeReceive();
t.ui.receive = true;
t.ui.receiveTab = "sol";
staleConfirm.on.click();
assert.match(text(drawn(() => receiveDialog())), /Private SOL address/);
for (const change of ["wallet", "network", "balance"]) {
  const confirm = prompt("sol");
  const original = t.state.g.network;
  if (change === "wallet") t.state.gid = "elsewhere";
  if (change === "network") t.state.g.network = "mainnet";
  if (change === "balance") c.balances.error = "offline";
  confirm.on.click();
  t.state.gid = gid;
  t.state.g.network = original;
  ready();
  assert.ok(!text(drawn(() => receiveDialog())).includes(expectedPublic));
  closeReceive();
  t.ui.receive = true;
  t.ui.receiveTab = "sol";
}
prompt("sol").on.click();
dlg = drawn(() => receiveDialog());
assert.match(text(dlg), /SOL payment links are disabled/);
assert.equal(all(dlg, n => n.tag === "input").length, 0);
assert.match(text(dlg), /Public SOL address/);
assert.ok(text(dlg).includes(expectedPublic), "Public SOL shows the shared group-key address");
assert.ok(!text(dlg).includes(expectedPrivate), "private address is hidden while Public is active");
assert.match(text(dlg), /Any Solana wallet or exchange can send to this address/);
assert.equal(byKey(dlg, "receive-side-sol-public").attrs["aria-pressed"], "true");

// QR toggle works on the public address
byKey(dlg, "receive-qr-sol").on.click();
dlg = drawn(() => receiveDialog());
assert.equal(byKey(dlg, "receive-qr-sol").attrs["aria-expanded"], "true");

// Changing tabs requires fresh consent even for the same public address.
t.ui.receiveTab = "usdc";
dlg = drawn(() => receiveDialog());
assert.match(text(dlg), /Private USDC address/);
prompt("usdc").on.click();
dlg = drawn(() => receiveDialog());
assert.match(text(dlg), /Public USDC address/);
assert.ok(text(dlg).includes(expectedPublic), "Public USDC shows the shared group-key address");

// Public USDC payment request includes the cluster's spl-token mint; SOL does not
const usdcAmt = all(dlg, (n) => n.tag === "input" && n.attrs["aria-label"] === "Request amount in USDC")[0];
const usdcLink = all(dlg, (n) => n.className === "receive-request-link")[0];
usdcAmt.on.input({ target: { value: "25" } });
assert.equal(usdcLink.textContent, `solana:${expectedPublic}?amount=25&spl-token=${DEVNET_USDC_MINT}`);

t.ui.receiveTab = "sol";
dlg = drawn(() => receiveDialog());
assert.match(text(dlg), /Private SOL address/);
assert.equal(publicSolanaRequestUri("sol", expectedPublic, "1.5", "Solana Devnet"), "");
assert.equal(publicSolanaRequestUri("usdc", expectedPublic, "25", "Solana Mainnet"),
  `solana:${expectedPublic}?amount=25&spl-token=${MAINNET_USDC_MINT}`);
assert.equal(publicSolanaRequestUri("usdc", expectedPublic, "1.0000001", "Solana Mainnet"), "");
assert.equal(publicSolanaRequestUri("sol", expectedPublic, "0", "Solana Devnet"), "");
assert.equal(publicSolanaRequestUri("sol", expectedPublic, "1", "Unknown"), "");
prompt("sol").on.click();
const revealed = drawn(() => receiveDialog());
const staleQr = byKey(revealed, "receive-qr-sol");
const copy = all(revealed, n => n.attrs?.["data-receive-copy-actions"] === "sol")[0].kids[0];
copy.isConnected = true;
let writes = 0;
Object.defineProperty(globalThis, "navigator", { configurable: true,
  value: { clipboard: { writeText: async () => { writes++; } } } });
c.balances.receive.started -= 31000;
const previous = t.ui.receiveQr;
staleQr.on.click();
await copy.on.click({ currentTarget: copy });
assert.equal(t.ui.receiveQr, previous);
assert.equal(writes, 0);
assert.ok(!text(drawn(() => receiveDialog())).includes(expectedPublic));
ready();
const expired = drawn(() => receiveDialog());
assert.ok(!text(expired).includes(expectedPrivate) && !text(expired).includes(expectedPublic));
byKey(expired, "receive-return-private").on.click();
assert.match(text(drawn(() => receiveDialog())), /Private SOL address/);
const stalePublic = byKey(dlg, "receive-side-sol-public");

// Closing Receive resets the side back to Private
closeReceive();
t.ui.receive = true;
t.ui.receiveTab = "usdc";
stalePublic.on.click();
dlg = drawn(() => receiveDialog());
assert.match(text(dlg), /Private USDC address/);
assert.ok(text(dlg).includes(expectedPrivate), "reopening Receive defaults back to Private");

// Moved wallet hides the public address and switch
t.state.g.movedTo = "other-gid";
dlg = drawn(() => receiveDialog());
assert.equal(byKey(dlg, "receive-side-usdc-public"), undefined, "moved wallet hides Public switch");
assert.ok(!text(dlg).includes(expectedPublic), "moved wallet hides public address");
delete t.state.g.movedTo;

globalThis.zigsPrivateSession = true;
assert.equal(sharedReceiveInfo("sol"), null);
assert.equal(byKey(drawn(() => receiveDialog()), "receive-side-usdc-public"), undefined);
delete globalThis.zigsPrivateSession;

// Tor wallet hides the public address and switch
globalThis.zigsTorWallet = true;
assert.equal(sharedReceiveInfo("sol"), null, "Tor wallet has no sharedReceiveInfo");
dlg = drawn(() => receiveDialog());
assert.equal(byKey(dlg, "receive-side-usdc-public"), undefined, "Tor wallet hides Public switch");
delete globalThis.zigsTorWallet;

console.log("sol-shared-receive: ok");
process.exit(0);
