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
  return !!sharedReceiveInfo();
}, 30000);

const expectedPublic = base58(agreement(t.sol.ctl).done.groupKey);
const expectedPrivate = agreement(t.sol.ctl).done.pdaAddress;
assert.deepEqual(sharedReceiveInfo(), {
  address: expectedPublic,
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

byKey(dlg, "receive-side-sol-public").on.click();
dlg = drawn(() => receiveDialog());
assert.match(text(dlg), /Public SOL address/);
assert.ok(text(dlg).includes(expectedPublic), "Public SOL shows the shared group-key address");
assert.ok(!text(dlg).includes(expectedPrivate), "private address is hidden while Public is active");
assert.match(text(dlg), /Any Solana wallet or exchange can send to this address/);
assert.equal(byKey(dlg, "receive-side-sol-public").attrs["aria-pressed"], "true");

// QR toggle works on the public address
byKey(dlg, "receive-qr-sol").on.click();
dlg = drawn(() => receiveDialog());
assert.equal(byKey(dlg, "receive-qr-sol").attrs["aria-expanded"], "true");

// USDC tab inherits the Public side and shows the same shared public address
t.ui.receiveTab = "usdc";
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
const solAmt = all(dlg, (n) => n.tag === "input" && n.attrs["aria-label"] === "Request amount in SOL")[0];
const solLink = all(dlg, (n) => n.className === "receive-request-link")[0];
solAmt.on.input({ target: { value: "1.5" } });
assert.equal(solLink.textContent, `solana:${expectedPublic}?amount=1.5`);

assert.equal(publicSolanaRequestUri("usdc", expectedPublic, "25", "Solana Mainnet"),
  `solana:${expectedPublic}?amount=25&spl-token=${MAINNET_USDC_MINT}`);
assert.equal(publicSolanaRequestUri("usdc", expectedPublic, "1.0000001", "Solana Mainnet"), "");
assert.equal(publicSolanaRequestUri("sol", expectedPublic, "0", "Solana Devnet"), "");
assert.equal(publicSolanaRequestUri("sol", expectedPublic, "1", "Unknown"), "");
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
assert.equal(sharedReceiveInfo(), null);
assert.equal(byKey(drawn(() => receiveDialog()), "receive-side-usdc-public"), undefined);
delete globalThis.zigsPrivateSession;

// Tor wallet hides the public address and switch
globalThis.zigsTorWallet = true;
assert.equal(sharedReceiveInfo(), null, "Tor wallet has no sharedReceiveInfo");
dlg = drawn(() => receiveDialog());
assert.equal(byKey(dlg, "receive-side-usdc-public"), undefined, "Tor wallet hides Public switch");
delete globalThis.zigsTorWallet;

console.log("sol-shared-receive: ok");
process.exit(0);
