// Real workerd + SQLite Durable Objects. Isolated local state; no deployment or chain calls.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { newBusinessIdentity, signedBusinessRequest } from "../../web/business-auth.js";
const { Miniflare, Log, LogLevel, convertV4MiniflareOptions } = createRequire(new URL("../package.json", import.meta.url))("miniflare");
const { build } = createRequire(new URL("../../web/package.json", import.meta.url))("esbuild");
const directory = mkdtempSync(join(tmpdir(), "zigs-plans-runtime-")), bundle = join(directory, "worker.mjs");
await build({ entryPoints: [fileURLToPath(new URL("../src/index.js", import.meta.url))], outfile: bundle,
  bundle: true, format: "esm", platform: "browser", target: "es2024", external: ["cloudflare:workers"], logLevel: "silent" });
// This test-only subclass seeds synthetic operational state without claiming a payment.
// It exercises the real schedule implementation against SQLite alarm storage.
const alarmProbe = `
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
  durableObjects: { WALLET_PLANS: { className: "WalletPlans", useSQLite: true }, STORE: { className: "Store", useSQLite: true },
    ALARM_PROBE: { className: "PlanAlarmProbe", useSQLite: true } },
  durableObjectsPersist: join(directory, "state"), log: new Log(LogLevel.NONE),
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
  const scope = "ef".repeat(16);
  assert.equal((await command(scope, { type: "business.create", label: "Example business" })).status, 200);
  const snapshot = await command(scope, { type: "business.snapshot" });
  assert.equal(snapshot.value.member.role, "admin"); assert.equal(snapshot.value.billingReady, false);
  assert.equal((await command(scope, { type: "billing.invoice" })).status, 503);
  const stranger = await mf.dispatchFetch(origin + `/api/business/${scope}/commands`, { method: "POST", body: JSON.stringify({ type: "business.snapshot" }) });
  assert.equal(stranger.status, 401);
  const unconfiguredFees = await mf.dispatchFetch(origin + "/near/swap", { method: "POST", body: "{}" });
  assert.equal(unconfiguredFees.status, 503, "the plan release cannot execute swaps without its fee adapter");
  const probes = await mf.getDurableObjectNamespace("ALARM_PROBE");
  const alarmResult = await probes.get(probes.idFromName("synthetic-scheduler")).fetch("https://probe.example.invalid/");
  assert.equal(alarmResult.status, 200);
  assert.deepEqual(await alarmResult.json(), { earliestPreserved: true, stoppedWhenPaused: true });
  console.log("workerd SQLite: signed API, transactional free reservations, Store RPC existence, membership, and disabled billing pass");
} finally { await mf.dispose(); rmSync(directory, { recursive: true, force: true }); }
