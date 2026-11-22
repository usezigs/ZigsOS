// Real browser shim + real local Worker. Fresh profiles; only inert synthetic documents.
import assert from "node:assert/strict";
import { disposableRelay } from "./disposable-relay.mjs";
import { launchTestBrowser } from "../solspike/harness/browser-test.mjs";
const relay = await disposableRelay();
let browser;
try {
  browser = await launchTestBrowser();
  const a = await browser.newPage(), b = await browser.newPage();
  for (const page of [a, b]) {
    await page.goto(relay.origin);
    await page.addScriptTag({ url: relay.origin + "/shim.js" });
  }
  const gid = await a.evaluate(async () => {
    const auth = await import("/relay-write-auth.js");
    const secret = btoa(String.fromCharCode(...new Uint8Array(32).fill(15))).replace(/=+$/, "");
    const key = await auth.relayWriteKey(secret), gid = await auth.relayNamespace(key);
    const db = await window.zigs.use("db");
    db.setWriteKeyResolver(async () => key, auth.signedRelayCommand);
    await db.doc(`groups/${gid}/meta/wallet`).set({ synthetic: "original" });
    return gid;
  });
  const denied = await b.evaluate(async gid => {
    const db = await window.zigs.use("db");
    const ref = db.doc(`groups/${gid}/meta/wallet`);
    await ref.get();
    try { await ref.set({ synthetic: "corrupt" }); return false; }
    catch (error) { return error.code === "permission_denied"; }
  }, gid);
  assert.equal(denied, true);
  await a.evaluate(async gid => {
    const db = await window.zigs.use("db");
    await db.doc(`groups/${gid}/meta/wallet`).update({ afterAttack: "preserved" });
  }, gid);
  await b.waitForFunction(async gid => {
    const db = await window.zigs.use("db"), snap = await db.doc(`groups/${gid}/meta/wallet`).get();
    return snap.data()?.afterAttack === "preserved" && snap.data()?.synthetic === "original";
  }, gid);
  console.log("relay-browser: shim registered and authenticated writes; unrelated profile refused; legitimate updates and intact mirror recovered after attack");
} finally { if (browser) await browser.close(); await relay.stop(); }
