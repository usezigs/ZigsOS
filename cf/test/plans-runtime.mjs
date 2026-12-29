// Real workerd + SQLite Durable Objects. Isolated local state; no deployment or chain calls.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { termsFingerprint } from "../../web/wallet-plan-model.js";
import { newBusinessIdentity, signedBusinessRequest } from "../../web/business-auth.js";
const { Miniflare, Log, LogLevel, convertV4MiniflareOptions } = createRequire(new URL("../package.json", import.meta.url))("miniflare");
const { build } = createRequire(new URL("../../web/package.json", import.meta.url))("esbuild");
const directory = mkdtempSync(join(tmpdir(), "zigs-plans-runtime-")), bundle = join(directory, "worker.mjs");
await build({ entryPoints: [fileURLToPath(new URL("../src/index.js", import.meta.url))], outfile: bundle,
  bundle: true, format: "esm", platform: "browser", target: "es2024", external: ["cloudflare:workers"], logLevel: "silent" });
// This test-only subclass seeds synthetic operational state without claiming a payment.
// It exercises the real schedule implementation against SQLite alarm storage.
const alarmProbe = `
export class CampaignProbe extends WalletPlans {
  async seedCount(claimed) { await this.ctx.storage.put("campaign", { claimed, reserved: 0 }); }
  async seedBusiness(scope, actor, withInvoice = false) {
    const ledger = new PlansLedger(this.ctx.storage, this.env, { scope });
    await ledger.run({ type: "business.create", label: "Example business" }, actor);
    if (withInvoice) return ledger.run({ type: "billing.invoice" }, actor);
  }
}
export class NativeStoreProbe extends Store {
  async seedCreated(walletId) {
    this.sql.exec("INSERT OR REPLACE INTO docs(path,data) VALUES(?,?)", "groups/" + walletId, "{}");
  }
}
export class PlanAlarmProbe extends WalletPlans {
  async fetch() {
    const scope = "11".repeat(16), actor = "22".repeat(32), walletId = "33".repeat(10), now = Date.now();
    const ledger = new PlansLedger(this.ctx.storage, this.env, { scope });
    await ledger.run({ type: "business.create" }, actor);
    const business = await this.ctx.storage.get("business"), member = await this.ctx.storage.get("member:" + actor);
    business.subscription = { status: "active", periodEnd: now + 86400000 };
    business.wallets[walletId] = { id: walletId, status: "attached" };
    member.wallets[walletId] = ["payouts.prepare", "schedules.manage"];
    await this.ctx.storage.put("business", business); await this.ctx.storage.put("member:" + actor, member);
    const batchId = "44".repeat(16);
    await ledger.run({ type: "batch.save", id: batchId, operationId: "55".repeat(16), walletId, kind: "template",
      rows: [{ label: "Example", asset: "ZEC", route: "zec-shielded", address: "u1" + "q".repeat(70), amountAtomic: "10000000" }] }, actor);
    const firstId = "66".repeat(16), laterId = "77".repeat(16);
    await ledger.run({ type: "schedule.save", walletId, id: firstId, batchId, nextAt: now + 600000, intervalDays: 7 }, actor);
    const firstAlarm = await this.ctx.storage.getAlarm();
    await ledger.run({ type: "schedule.save", walletId, id: laterId, batchId, nextAt: now + 1200000, intervalDays: 7 }, actor);
    const preserved = firstAlarm === await this.ctx.storage.getAlarm();
    await ledger.run({ type: "schedule.state", walletId, id: firstId, status: "paused" }, actor);
    await ledger.run({ type: "schedule.state", walletId, id: laterId, status: "paused" }, actor);
    await this.ctx.storage.deleteAlarm(); // Simulate consumption when the platform fires it.
    await this.service.alarm();
    return Response.json({ earliestPreserved: preserved, stoppedWhenPaused: await this.ctx.storage.getAlarm() === null });
  }
}`;
const options = convertV4MiniflareOptions({ script: readFileSync(bundle, "utf8") + alarmProbe, modules: true, compatibilityDate: "2026-09-15",
  bindings: { PLANS_ENABLED: "1", BUSINESS_FEATURES_READY: "0", DEV_NO_AUTH: "1" },
  durableObjects: { WALLET_PLANS: { className: "CampaignProbe", useSQLite: true }, STORE: { className: "NativeStoreProbe", useSQLite: true },
    ALARM_PROBE: { className: "PlanAlarmProbe", useSQLite: true } },
  resourcePersistencePath: join(directory, "state"), log: new Log(LogLevel.NONE),
  outboundService: () => new Response("External traffic disabled in this test", { status: 403 }) });
options.telemetry = { enabled: false };
const mf = new Miniflare(options);
try {
  const origin = "https://wallet.example.invalid", identity = await newBusinessIdentity();
  const command = async (scope, body) => {
    const path = scope === "campaign" ? "/api/plans/commands" : `/api/business/${scope}/commands`;
    const req = await signedBusinessRequest(identity, origin + path, { body });
    const response = await mf.dispatchFetch(req.url, { method: req.method, headers: Object.fromEntries(req.headers), body: await req.text() });
    return { status: response.status, value: await response.json() };
  };
  const counter = await mf.dispatchFetch(origin + "/api/plans/campaign");
  assert.equal(counter.status, 200); assert.equal((await counter.json()).claimed, 0);
  const creation = { type: "creation.reserve", walletId: "ab".repeat(10), creationId: "cd".repeat(16), expectedPriceLamports: "0" };
  const reserved = await command("campaign", creation); assert.equal(reserved.status, 200);
  assert.equal(reserved.value.claim.status, "reserved");
  assert.equal((await command("campaign", creation)).value.claim.creationId, creation.creationId);
  const confirmation = await command("campaign", { ...creation, type: "creation.confirm" });
  assert.equal(confirmation.status, 409); assert.equal(confirmation.value.error.code, "creation_pending");
  assert.equal((await command("campaign", { ...creation, type: "creation.release" })).value.claim.status, "cancelled");
  const plans = await mf.getDurableObjectNamespace("WALLET_PLANS");
  await plans.get(plans.idFromName("campaign")).seedCount(9999);
  const last = [1, 2].map((n) => ({ ...creation, walletId: String(n).repeat(20), creationId: String(n).repeat(32) }));
  const concurrent = await Promise.all(last.map((c) => command("campaign", c)));
  assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 409]);
  const winner = last[concurrent.findIndex((r) => r.status === 200)];
  const nativeStores = await mf.getDurableObjectNamespace("STORE");
  await nativeStores.get(nativeStores.idFromName("g:" + winner.walletId)).seedCreated(winner.walletId);
  const resume = await command("campaign", { ...winner, type: "creation.status" });
  assert.equal(resume.value.claim.status, "reserved");
  for (let i = 0; i < 2; i++) {
    assert.equal((await command("campaign", { ...winner, type: "creation.confirm" })).value.claim.status, "confirmed");
  }
  const full = await (await mf.dispatchFetch(origin + "/api/plans/campaign")).json();
  assert.deepEqual([full.claimed, full.reserved, full.remaining], [10000, 0, 0]);
  const receipt = plans.get(plans.idFromName("billing-receipt:mainnet:" + "00".repeat(32)));
  const bindings = ["11".repeat(32), "22".repeat(32)];
  const owners = await Promise.all(bindings.map((hash) => receipt.claimPrivateReceipt(hash)));
  assert.equal(owners.filter(Boolean).length, 1);
  assert.ok(await receipt.claimPrivateReceipt(bindings[owners.indexOf(true)]));
  const scope = "ef".repeat(16);
  async function checkSalesBoundary(send) {
    for (const type of ["business.create", "billing.invoice", "wallet.reserve", "wallet.attach"]) {
      const result = await send(scope, { type, label: "Example business" });
      assert.equal(result.status, 403, type);
      assert.equal(result.value.error.code, "contact_sales", type);
    }
  }
  await checkSalesBoundary(command);
  await plans.get(plans.idFromName(scope)).seedBusiness(scope, identity.signPk);
  const snapshot = await command(scope, { type: "business.snapshot" });
  assert.equal(snapshot.value.member.role, "admin"); assert.equal(snapshot.value.billingReady, false);
  await checkSalesBoundary(command);
  const stranger = await mf.dispatchFetch(origin + `/api/business/${scope}/commands`, { method: "POST", body: JSON.stringify({ type: "business.snapshot" }) });
  assert.equal(stranger.status, 401);
  const unconfiguredFees = await mf.dispatchFetch(origin + "/near/swap", { method: "POST", body: "{}" });
  assert.equal(unconfiguredFees.status, 503, "the plan release cannot execute swaps without its fee adapter");
  const probes = await mf.getDurableObjectNamespace("ALARM_PROBE");
  const alarmResult = await probes.get(probes.idFromName("synthetic-scheduler")).fetch("https://probe.example.invalid/");
  assert.equal(alarmResult.status, 200);
  assert.deepEqual(await alarmResult.json(), { earliestPreserved: true, stoppedWhenPaused: true });
  const devReceiver = "solana-devnet:" + "00".repeat(99);
  const receiverHash = await termsFingerprint(devReceiver);
  const devOptions = convertV4MiniflareOptions({ script: readFileSync(bundle, "utf8") + alarmProbe,
    modules: true, compatibilityDate: "2026-09-15", bindings: { PLANS_ENABLED: "1", DEV_NO_AUTH: "1",
      BUSINESS_FEATURES_READY: "1", PLANS_TEST_NETWORK: "devnet", ZOLANA_BILLING_RECEIVER: devReceiver },
    durableObjects: { DEVNET_WALLET_PLANS: { className: "CampaignProbe", useSQLite: true } },
    serviceBindings: { ZOLANA_BILLING_VERIFIER: async (req) => {
      const b = await req.json();
      assert.equal(b.network, "devnet"); assert.equal(b.receiver, devReceiver);
      const bound = { invoiceId: b.invoiceId, bindingHash: b.bindingHash, receiverHash, private: true, network: "devnet" };
      if (new URL(req.url).pathname === "/prepare-private-invoice") return Response.json({ ...bound, ready: true });
      return Response.json({ ...bound, amountLamports: b.amountLamports, commitment: "finalized",
        verified: true, paymentId: await termsFingerprint(b.receiptHint), paidAt: Date.now() });
    } }, resourcePersistencePath: join(directory, "devnet-state"), log: new Log(LogLevel.NONE) });
  devOptions.telemetry = { enabled: false };
  const dev = new Miniflare(devOptions);
  try {
    const ns = await dev.getDurableObjectNamespace("DEVNET_WALLET_PLANS");
    await ns.get(ns.idFromName("campaign")).seedCount(10000);
    const devCommand = async (scope, body) => {
      const path = scope === "campaign" ? "/api/plans/commands" : "/api/business/" + scope + "/commands";
      const req = await signedBusinessRequest(identity, origin + path, { body });
      const res = await dev.dispatchFetch(req.url, { method: req.method, headers: Object.fromEntries(req.headers), body: await req.text() });
      return { status: res.status, value: await res.json() };
    };
    const one = await devCommand("campaign", { ...creation, expectedPriceLamports: "100000000" });
    assert.equal(one.status, 200); assert.equal(one.value.invoice.network, "devnet");
    // Keep cross-scope receipt replay coverage using a test-only pre-issued invoice.
    await checkSalesBoundary(devCommand);
    const pro = await ns.get(ns.idFromName(scope)).seedBusiness(scope, identity.signPk, true);
    await checkSalesBoundary(devCommand);
    assert.equal(pro.invoice.amountLamports, "1000000000");
    const confirm = (id, hint) => ({ type: "billing.confirm", invoiceId: id, receiptHint: hint });
    const both = await Promise.all([devCommand("campaign", confirm(one.value.invoice.id, "shared-test-note")),
      devCommand(scope, confirm(pro.invoice.id, "shared-test-note"))]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    assert.equal(both.find((r) => r.status === 409).value.error.code, "payment_reused");
    for (const [index, [target, invoice]] of [["campaign", one.value.invoice], [scope, pro.invoice]].entries()) {
      const result = await devCommand(target, confirm(invoice.id, "separate-test-note-" + index));
      assert.equal(result.value.invoice.status, "paid");
    }
    const before = (await devCommand(scope, { type: "business.snapshot" })).value.business.subscription;
    await devCommand(scope, confirm(pro.invoice.id, "duplicate-callback"));
    const after = (await devCommand(scope, { type: "business.snapshot" })).value.business.subscription;
    assert.deepEqual(after, before);
  } finally { await dev.dispose(); }
  // Reopen the same SQLite storage with a fresh Worker and verify the last claim survives.
  await mf.dispose();
  const reopened = new Miniflare(options);
  try {
    const response = await reopened.dispatchFetch(origin + "/api/plans/campaign");
    assert.equal(response.status, 200);
    const { claimed, reserved, remaining } = await response.json();
    assert.deepEqual([claimed, reserved, remaining], [10000, 0, 0]);
  } finally { await reopened.dispose(); }
  console.log("workerd SQLite: signed API, transactional free reservations, Store RPC existence, membership, and disabled billing pass");
} finally { await mf.dispose(); rmSync(directory, { recursive: true, force: true }); }
