// Phase 5 step 4: Receive public ZEC toggle (Private | Public on ZEC tab).
import assert from "node:assert/strict";
import { loadRig } from "./sol-rig.mjs";

const rig = await loadRig();
const { closeReceive, receiveDialog } = await import("../app-send.js");
const { state, ui } = await import("../app-state.js");
const { groupTaddress } = await import("../app-taddress.js");

const makeNode = (tag) => {
  const attrs = {}, children = [];
  const node = Object.create(globalThis.Node.prototype);
  Object.assign(node, {
    tag, attrs, children, style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} },
    hidden: false, isConnected: true,
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k] ?? null; },
    removeAttribute(k) { delete attrs[k]; },
    append(...xs) {
      for (const x of xs) if (x != null && x !== false) {
        if (typeof x === "object") x.parentElement = node;
        children.push(x);
      }
    },
    replaceChildren(...xs) {
      children.length = 0;
      node.append(...xs);
    },
    appendChild(x) { children.push(x); return x; },
    addEventListener(ev, fn) { node["on" + ev] = fn; },
    querySelector() { return null; },
    matches() { return false; },
  });
  Object.defineProperties(node, {
    className: {
      get() { return attrs.class || ""; },
      set(v) { attrs.class = String(v); },
    },
    textContent: {
      get() { return children.map((c) => typeof c === "string" ? c : c.textContent || "").join(""); },
      set(v) { children.length = 0; if (v != null) children.push(String(v)); },
    },
  });
  return node;
};

const renderReceive = () => {
  const origDoc = globalThis.document;
  globalThis.document = new Proxy(origDoc, {
    get(t, k) {
      if (k === "createElement") return makeNode;
      if (k === "createElementNS") return (_ns, tag) => makeNode(tag);
      if (k === "createTextNode") return (s) => String(s);
      return t[k];
    },
  });
  try { return receiveDialog(); } finally { globalThis.document = origDoc; }
};

const byAttr = (root, name, value) => {
  if (!root || typeof root !== "object") return null;
  if (root.getAttribute?.(name) === value) return root;
  for (const ch of root.children || []) {
    const hit = byAttr(ch, name, value);
    if (hit) return hit;
  }
  return null;
};

await rig.wallet({ name: "ReceiveZec" });
await rig.waitFor("group P2SH address", () => groupTaddress().address);
const taddr = groupTaddress().address;
assert.ok(taddr.startsWith("t2"), "expected testnet P2SH address");

// 1. Defaults to Private with Private | Public toggle visible.
ui.receive = true;
ui.receiveTab = "zec";
let dlg = renderReceive();
const pubBtn = byAttr(dlg, "data-key", "receive-zec-public");
const privBtn = byAttr(dlg, "data-key", "receive-zec-private");
assert.ok(pubBtn && privBtn, "Private | Public toggle is shown on ZEC Receive");
assert.equal(privBtn.getAttribute("aria-pressed"), "true");
assert.equal(pubBtn.getAttribute("aria-pressed"), "false");
assert.ok(byAttr(dlg, "data-receive-address", "zec"), "shows private address");
assert.equal(byAttr(dlg, "data-receive-address", "zec-public"), null);

// 2. Switching to Public shows the group P2SH address, disclosure, and zcash: request link.
pubBtn.onclick();
assert.equal(ui.receiveZecSide, "public");
dlg = renderReceive();
const addrEl = byAttr(dlg, "data-receive-address", "zec-public");
assert.ok(addrEl, "shows public ZEC address");
assert.equal(addrEl.textContent.trim(), taddr);
assert.match(dlg.textContent, /visible on the Zcash blockchain/i);
assert.ok(byAttr(dlg, "data-key", "receive-qr-zec-public"), "QR toggle shown");
const amtInput = byAttr(dlg, "inputmode", "decimal");
assert.ok(amtInput, "Request an amount input present");
amtInput.oninput({ target: { value: "1.250000000" } });
const linkOut = byAttr(dlg, "class", "receive-request-link");
assert.equal(linkOut.textContent, "", "rejects ZEC request amounts with >8 decimals");
amtInput.oninput({ target: { value: "1.25" } });
assert.equal(linkOut.textContent, `zcash:${taddr}?amount=1.25`);
byAttr(dlg, "data-key", "receive-qr-zec-public").onclick();
dlg = renderReceive();
assert.equal(byAttr(dlg, "class", "receive-request-link").textContent, `zcash:${taddr}?amount=1.25`,
  "QR toggle preserves request amount and link");

// 3. Closing Receive resets back to Private.
closeReceive();
assert.equal(ui.receiveZecSide, "private");
ui.receive = true;
dlg = renderReceive();
assert.equal(byAttr(dlg, "data-receive-address", "zec-public"), null);

// 4. Hidden in Private session and for moved wallets.
globalThis.zigsPrivateSession = true;
dlg = renderReceive();
assert.equal(byAttr(dlg, "data-key", "receive-zec-side"), null, "toggle hidden in Private session");
globalThis.zigsPrivateSession = false;

state.g.movedTo = "other-wallet";
dlg = renderReceive();
assert.equal(byAttr(dlg, "data-key", "receive-zec-side"), null, "toggle hidden on moved wallets");
delete state.g.movedTo;

// A public Solana wallet still needs the wallet and network checks for private ZEC.
const main = await rig.wallet({ name: "Mainnet receive", network: "mainnet" });
const { signPins } = await import("../app-filter.js");
const { plainOn } = await import("../app-sol.js");
signPins["solmode:" + main] = "mainnet-plain";
ui.plainServed = true;
assert.equal(plainOn(), true);
ui.receive = true;
ui.receiveTab = "zec";
ui.receiveQr = null;
dlg = renderReceive();
assert.ok(byAttr(dlg, "data-receive-address", "zec"));
const staleQr = byAttr(dlg, "data-key", "receive-qr-zec");
const staleAmount = byAttr(dlg, "inputmode", "decimal");
staleAmount.oninput({ target: { value: "0.5" } });
const staleAddressCopy = byAttr(dlg, "data-copy-label", "Copy ZEC address").parentElement;
const staleLinkCopy = byAttr(dlg, "data-copy-label", "Copy link").parentElement;
let copies = 0;
Object.defineProperty(globalThis.navigator, "clipboard", { configurable: true, value: {
  writeText: async () => { copies++; },
} });
await staleAddressCopy.onclick({ currentTarget: staleAddressCopy });
await staleLinkCopy.onclick({ currentTarget: staleLinkCopy });
assert.equal(copies, 2, "the current private ZEC address and request link can be copied");
state.wallet.network = "testnet";
staleQr.onclick();
assert.equal(ui.receiveQr, null, "a stale QR action cannot show the address");
await staleAddressCopy.onclick({ currentTarget: staleAddressCopy });
await staleLinkCopy.onclick({ currentTarget: staleLinkCopy });
assert.equal(copies, 2, "stale address and request link buttons cannot copy");
dlg = renderReceive();
assert.equal(byAttr(dlg, "data-receive-address", "zec"), null);
assert.equal(byAttr(dlg, "data-key", "receive-qr-zec"), null);
state.wallet.network = "mainnet";
state.wallet.address = "utest1" + "q".repeat(180);
assert.equal(byAttr(renderReceive(), "data-receive-address", "zec"), null);

console.log("public-zcash-receive ok");
process.exit(0);
