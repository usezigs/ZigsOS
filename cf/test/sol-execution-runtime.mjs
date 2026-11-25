// Synthetic W06 payment through the real wallet signer, hosted WebSocket and workerd SQLite.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { approve, rolesOf, signAsFee } from "../../web/sol/approve.js";
import { agreement } from "../../web/sol/ceremony.js";
import { CLUSTERS } from "../../web/sol/clusters.js";
import { base58 } from "../../web/sol/docs.js";
import { bodyOf } from "../../web/sol/execute.js";
import { executionContext } from "../../web/sol/execution-journal.js";
import { executionRelayFields, executionRelayPath, solSessionCoordinationPath } from "../../web/sol/execution-relay-protocol.js";
import { feeOf } from "../../web/sol/fee.js";
import { bytesOf, intentHex, pinsHex, snapshotHex, wireBase64 } from "../../web/sol/intent.js";
import { relayNamespace, relayWriteKey, signedRelayCommand } from "../../web/relay-write-auth.js";
import { answersOf } from "../../web/test/sol-chain.mjs";
import { G, transactOf } from "../../web/test/sol-fixture.mjs";
import { count, cur, installTestGroup, proposedPay } from "../../web/test/sol-pay-rig.mjs";
import { c, chain, gid, ssOf, t, waitFor, waitStatus } from "../../web/test/sol-setup.mjs";

const { Miniflare, Log, LogLevel, convertV4MiniflareOptions } =
  createRequire(new URL("../package.json", import.meta.url))("miniflare");
const { build } = createRequire(new URL("../../web/package.json", import.meta.url))("esbuild");
const directory = mkdtempSync(join(tmpdir(), "zigs-sol-execution-"));
const bundle = join(directory, "worker.mjs");
const origin = "https://wallet.example.invalid";
let mf, first, second, submitCaptured, handleClient, releaseClient;
await installTestGroup();
const id = cur.id = await proposedPay();
const sessionPath = `groups/${gid}/solsessions/${id}`;
const coordinationPath = solSessionCoordinationPath(sessionPath);
const relayReady = new Promise((resolve) => { releaseClient = resolve; });
const before = count("send");
c.host.sdb.solExecutionMode = async () => true;
c.host.sdb.solExecution = async (...args) => { await relayReady; return handleClient(...args); };
const store = c.host.sdb;
const document = store.doc.bind(store);
const coordinated = [];
let hostedCoordination;
store.doc = (path) => {
  const ref = document(path);
  if (path === sessionPath) return { ...ref, acquire: async () => ({ acquired: false }) };
  if (path !== coordinationPath) return ref;
  return { ...ref, async acquire(lease) {
    coordinated.push(lease.ttlMs);
    return hostedCoordination ? hostedCoordination(lease) : ref.acquire(lease);
  } };
};
await approve(c, ssOf(id), 1);
await approve(c, ssOf(id), 2);
await waitStatus(id, "signed");
assert.ok(coordinated.includes(10_000), "the updated signing package uses the coordination lease");
const { scope, fingerprint } = await executionContext(c, ssOf(id));
const enrollment = {
  cluster: scope.cluster,
  groupKey: G.group.key,
  seats: Object.fromEntries([1, 2, 3].map((seat) =>
    [seat, { feeKey: feeOf(c, seat).key, docKey: t.state.seats[seat].signPk }])),
  approvals: { [scope.digest]: fingerprint },
};
const writeKey = await relayWriteKey(t.gkeys[gid]);
const net = CLUSTERS[enrollment.cluster];
const wallet = answersOf(chain);
const sends = [];
const rpcMethods = [];
const failure = { InstructionError: [1, "InvalidArgument"] };
let confirmation = null;
let archived = null;
let loseAck = true;
let heldAcknowledgment;
const rpc = async (req) => {
  const { method, params, id: rpcId } = await req.json();
  rpcMethods.push(method);
  assert.equal(new URL(req.url).pathname, "/" + enrollment.cluster);
  let result;
  switch (method) {
    case "getGenesisHash":
      result = net.genesis;
      break;
    case "getAccountInfo": {
      const account = wallet.account({ account: params[0] });
      assert.equal(params[0], base58(ssOf(id).account));
      result = { value: { owner: net.program, executable: false,
        data: [Buffer.from(account.data, "hex").toString("base64"), "base64"] } };
      break;
    }
    case "simulateTransaction":
      assert.equal(params[1].sigVerify, true);
      assert.equal(params[1].replaceRecentBlockhash, false);
      result = { value: wallet.simulate({ tx: params[0] }) };
      break;
    case "sendTransaction":
      result = base58(Buffer.from(params[0], "base64").subarray(-64).toString("hex"));
      sends.push(result);
      if (heldAcknowledgment) await heldAcknowledgment.promise;
      if (loseAck) return new Response(null, { status: 502 });
      break;
    case "getSignatureStatuses":
      assert.equal(params[1].searchTransactionHistory, true);
      assert.ok(sends.includes(params[0][0]), "status always uses an original recorded signature");
      result = { value: [confirmation] };
      break;
    case "getTransaction":
      assert.equal(params[1].commitment, "finalized");
      assert.equal(params[1].maxSupportedTransactionVersion, 1);
      assert.ok(sends.includes(params[0]), "archived reads use an original recorded signature");
      result = archived;
      break;
    default: throw new Error("Unexpected mock RPC method");
  }
  return Response.json({ jsonrpc: "2.0", id: rpcId, result });
};

async function start(flag, pilot = enrollment) {
  const options = convertV4MiniflareOptions({
    script: readFileSync(bundle, "utf8"), modules: true, compatibilityDate: "2026-09-15",
    bindings: { DEV_NO_AUTH: "1", ...(flag === undefined ? {} : { SOL_EXECUTION_RELAY: flag }),
      ...(pilot ? { SOL_EXECUTION_ENROLLMENTS: JSON.stringify({ [gid]: pilot }) } : {}) },
    durableObjects: { STORE: { className: "Store", useSQLite: true } },
    serviceBindings: { SOL_EXECUTION_RPC: rpc },
    resourcePersistencePath: join(directory, "state"), log: new Log(LogLevel.NONE),
    outboundService: () => new Response("External traffic disabled in this test", { status: 403 }),
  });
  options.telemetry = { enabled: false };
  mf = new Miniflare(options);
}

async function connect() {
  const response = await mf.dispatchFetch(origin + "/ws?g=" + gid, { headers: { upgrade: "websocket" } });
  assert.equal(response.status, 101);
  const ws = response.webSocket;
  let init;
  const initialized = new Promise((resolve) => { init = resolve; });
  let rid = 0;
  const awaiting = new Map();
  ws.addEventListener("message", ({ data }) => {
    const reply = JSON.parse(data);
    if (reply.type === "init") init(reply);
    if (reply.type === "reply") {
      awaiting.get(reply.rid)?.(reply);
      awaiting.delete(reply.rid);
    }
  });
  ws.accept();
  assert.equal((await initialized).executionRelay, 1, "an enrolled wallet selects protected routing");
  async function raw(command) {
    const id = ++rid;
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error("No synthetic relay reply.")), 12000);
        awaiting.set(id, resolve);
        ws.send(JSON.stringify({ ...command, rid: id }));
      });
    } finally { clearTimeout(timer); awaiting.delete(id); }
  }
  const registration = await raw({ op: "register-writer", writeKey });
  assert.equal(registration.ok, true);
  return {
    close: () => ws.close(),
    raw,
    walletCommand: async ({ path = "groups/" + gid, ...command }) => raw(await signedRelayCommand(writeKey, gid, {
      ...command, path,
    })),
    async execution(command) { return this.walletCommand({ ...command, op: "sol-execution" }); },
  };
}

async function forwardBrowserSocket(page, observe = () => {}) {
  await page.routeWebSocket((url) => url.pathname === "/ws", async (route) => {
    const walletId = new URL(route.url()).searchParams.get("g");
    const response = await mf.dispatchFetch(origin + "/ws?g=" + walletId, { headers: { upgrade: "websocket" } });
    const ws = response.webSocket;
    if (response.status !== 101 || !ws) {
      await route.close({ code: 1011, reason: "synthetic relay unavailable" });
      return;
    }
    route.onMessage((message) => ws.send(message));
    route.onClose(() => ws.close());
    ws.addEventListener("close", () => void route.close({ code: 1001 }).catch(() => {}));
    ws.addEventListener("message", ({ data }) => { observe(JSON.parse(data)); route.send(data); });
    ws.accept();
  });
}

async function verifyBrowserRecovery(txId) {
  const { launchTestBrowser } = await import("../../solspike/harness/browser-test.mjs");
  const browser = await launchTestBrowser("chromium");
  const address = (await mf.ready).origin;
  const files = {
    "/fixture": ["text/html", "<!doctype html><title>Synthetic submission recovery</title>"],
    "/shim.js": ["text/javascript", readFileSync(new URL("../../web/shim.js", import.meta.url), "utf8")],
    "/relay-write-auth.js": ["text/javascript",
      readFileSync(new URL("../../web/relay-write-auth.js", import.meta.url), "utf8")],
  };
  try {
    for (const seat of [1, 2]) {
      const context = await browser.newContext(seat === 1 ? { viewport: { width: 1440, height: 900 } }
        : { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      try {
        await context.route("**/*", (route) => {
          const url = new URL(route.request().url());
          const file = url.origin === address ? files[url.pathname] : null;
          return file ? route.fulfill({ contentType: file[0], body: file[1] }) : route.abort();
        });
        const page = await context.newPage();
        await forwardBrowserSocket(page);
        await page.goto(address + "/fixture");
        await page.addScriptTag({ url: address + "/shim.js" });
        await page.evaluate(async ({ gid, writeKey }) => {
          const { signedRelayCommand } = await import("/relay-write-auth.js");
          const db = await window.zigs.use("db");
          db.setWriteKeyResolver(async () => writeKey, signedRelayCommand);
          db.join(gid);
        }, { gid, writeKey });
        await page.waitForFunction((gid) => localStorage.getItem("zf-sol-execution-relay-v1:" + gid) === "1", gid);
        const recovered = await page.evaluate(async ({ gid, command }) => {
          try { return await (await window.zigs.use("db")).solExecution(gid, command); }
          catch (error) { throw new Error(error?.code + " " + error?.message); }
        }, { gid, command: await proof("read", seat) });
        assert.equal(recovered.entry.txId, txId);
        assert.equal(recovered.seen.status, "finalized");
        assert.equal(recovered.eligible, false);
      } finally { await context.close(); }
    }
    console.log("sol-execution-runtime: two Chromium profiles recovered the same receipt");
  } finally { await browser.close(); }
}

// These are the unmodified assets served by the pre-W06 release, including its real
// execution reactor, relay shim and historical wallet WASM. No external RPC is reachable.
const LEGACY_BUILD = "b01c1985e6aef5bfdb96032fb13786b2f9bf1d4e";
async function verifyLegacyCutover() {
  await start("0", null);
  const address = (await mf.ready).origin;
  const { launchTestBrowser } = await import("../../solspike/harness/browser-test.mjs");
  const browser = await launchTestBrowser("chromium");
  const otherKey = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
  const otherId = await relayNamespace(otherKey);
  const files = new Map();
  const root = fileURLToPath(new URL("../../", import.meta.url));
  try {
    const open = async (options) => {
      const context = await browser.newContext({ ...options, serviceWorkers: "block" });
      await context.route("**/*", (route) => {
        const { origin, pathname } = new URL(route.request().url());
        if (origin !== address) return route.abort();
        if (pathname === "/fixture") {
          return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Legacy client fixture</title>" });
        }
        if (!/^\/[a-zA-Z0-9_/-]+\.(?:js|wasm)$/.test(pathname)) return route.abort();
        if (!files.has(pathname)) {
          files.set(pathname, execFileSync("git", ["show", `${LEGACY_BUILD}:web${pathname}`],
            { cwd: root, maxBuffer: 8 * 1024 * 1024 }));
        }
        const contentType = pathname.endsWith(".wasm") ? "application/wasm" : "text/javascript";
        return route.fulfill({ contentType, body: files.get(pathname) });
      });
      const page = await context.newPage();
      const leases = [];
      let protectedSocket = false;
      await forwardBrowserSocket(page, (reply) => {
        if (reply.type === "init" && reply.executionRelay === 1) protectedSocket = true;
        if (typeof reply.result?.acquired === "boolean") leases.push(reply.result.acquired);
      });
      await page.goto(address + "/fixture");
      await page.addScriptTag({ url: address + "/shim.js" });
      await page.evaluate(async ({ gid, writeKey, otherId, otherKey }) => {
        const { signedRelayCommand } = await import("/relay-write-auth.js");
        const db = await window.zigs.use("db");
        const keys = { [gid]: writeKey, [otherId]: otherKey };
        db.setWriteKeyResolver(async (id) => keys[id], signedRelayCommand);
        await db.doc(`groups/${gid}`).get();
        await import("/sol/execute.js");
      }, { gid, writeKey, otherId, otherKey });
      return { page, leases, protectedSocket: () => protectedSocket };
    };

    const desktop = await open({ viewport: { width: 1440, height: 900 } });
    const expires = Math.floor(Date.now() / 1000) + 120;
    const signedPayment = { ...ssOf(id), expiry: String(ssOf(id).expiry) };
    assert.ok(Number(signedPayment.expiry) >= expires, "fixture payment remains active during cutover");
    const queuedLease = await signedRelayCommand(writeKey, gid, {
      op: "acquire", path: sessionPath, holder: "queued-legacy-client", ttlMs: 60_000,
    });
    assert.equal(desktop.protectedSocket(), false);
    await mf.dispose();
    await start("1");
    await waitFor("the open old tab reconnects to a protected relay", desktop.protectedSocket, 15_000);
    first = await connect();
    assert.deepEqual((await first.raw(queuedLease)).result, { acquired: false });
    first.close(); first = null;

    const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    for (const tab of [desktop, phone]) {
      const calls = await tab.page.evaluate(async ({ gid, session, docs, sol, wallet }) => {
        const { maybeExecute } = await import("/sol/execute.js");
        const W = await import("/sol/wasm/sol_wasm.js");
        W.initSync({ module: await (await fetch("/sol/wasm/sol_wasm_bg.wasm")).arrayBuffer() });
        const db = await window.zigs.use("db");
        const rpcUrl = "https://rpc.example.invalid";
        const rpcCalls = [];
        const control = { W, gid, base: `groups/${gid}`, docs, wallet, rpcUrl, inited: rpcUrl,
          sessions: [session], sending: {}, execWait: {}, execErrors: {}, tries: {},
          host: { sdb: db, state: { gid }, seatIds: () => [1, 2, 3], localSeats: () => [1],
            sec: () => ({ sol }), canWriteAs: () => true, render: () => {},
            solExecutionStore: { load: () => null } },
          worker: { async call(method) {
            rpcCalls.push(method);
            if (method !== "balance") throw new Error("Legacy execution advanced beyond the lease fence");
            return { lamports: "50000000" };
          } },
        };
        await new Promise((resolve, reject) => {
          maybeExecute(control, session, { launch: (_control, _key, step) => step().then(resolve, reject) });
        });
        return rpcCalls;
      }, { gid, session: signedPayment, docs: { soldone: c.docs.soldone, solfee: c.docs.solfee },
        sol: t.sec(gid, 1).sol, wallet: c.wallet });
      assert.deepEqual(calls, ["balance"]);
      assert.deepEqual(tab.leases, [false], "the historical executor is refused its payment lease");
    }
    const unaffected = await phone.page.evaluate(async ({ gid, otherId, id }) => {
      const db = await window.zigs.use("db");
      const lease = (path) => db.doc(path).acquire({ holder: "synthetic-control", ttlMs: 60_000 });
      return Promise.all([lease(`groups/${otherId}/solsessions/${id}`), lease(`groups/${gid}/solgate/1`)]);
    }, { gid, otherId, id });
    assert.deepEqual(unaffected, [{ acquired: true }, { acquired: true }]);
    assert.equal(sends.length, 0);
    console.log("sol-execution-runtime: historical desktop and mobile clients held at cutover; unrelated leases available");
  } finally {
    await browser.close();
    await mf?.dispose();
    mf = null;
  }
}

async function proof(action, seat, extra = {}) {
  const { cluster, digest } = scope;
  const challenge = crypto.randomUUID();
  const validUntil = Math.floor(Date.now() / 1000) + 20;
  const request = { action, cluster, digest, challenge, validUntil, ...extra };
  const { by, sig } = await c.host.signedDoc(gid, executionRelayPath(action, digest, challenge), seat,
    executionRelayFields(request));
  return { ...request, by, sig };
}

async function candidate(seat, expected) {
  const ss = ssOf(id);
  const fee = feeOf(c, seat), body = bodyOf(ss.body);
  const { blockhashHex: blockhash } = wallet.blockhash({});
  const intent = bytesOf(intentHex("execute", { ...body, signature: ss.signature, blockhash }));
  const inputs = {
    pins: bytesOf(pinsHex(agreement(c).done, fee.key, c.genesis)),
    snapshot: bytesOf(snapshotHex(rolesOf(c, seat, "execute"))),
  };
  const data = bytesOf(transactOf(G.pay, body.expiry, { proof: "ab", root: 222 }));
  const message = c.W.compile_message(intent, inputs.pins, data);
  const signature = signAsFee(c, seat, message, intent, inputs);
  return proof("submit", seat, {
    tx: wireBase64(message, bytesOf(signature)), txId: base58(signature), expected, fingerprint,
  });
}

try {
  await build({ entryPoints: [fileURLToPath(new URL("../src/index.js", import.meta.url))],
    outfile: bundle, bundle: true, format: "esm", platform: "browser", target: "es2024",
    external: ["cloudflare:workers"], logLevel: "silent" });
  if (process.argv.includes("--browser")) await verifyLegacyCutover();
  await start();
  first = await connect();
  assert.equal((await first.walletCommand({ op: "set", revision: 0, data: {} })).ok, true);
  const disabled = await first.execution(await proof("read", 1));
  assert.equal(disabled.ok, true);
  assert.equal(disabled.result.eligible, false);
  const lease = { op: "acquire", holder: "synthetic-session", ttlMs: 60_000 };
  assert.deepEqual((await first.walletCommand({ ...lease, path: sessionPath })).result, { acquired: false });
  assert.deepEqual((await first.walletCommand({ ...lease, path: coordinationPath })).result, { acquired: true });
  assert.equal((await first.execution(await candidate(1, 0))).ok, false);
  assert.equal(sends.length, 0);
  first.close(); first = null;
  await mf.dispose();

  await start("1");
  first = await connect();
  second = await connect();
  assert.deepEqual((await second.walletCommand({ ...lease, path: sessionPath })).result, { acquired: false });
  handleClient = async (walletId, command) => {
    assert.equal(walletId, gid);
    if (command.action === "submit") {
      submitCaptured = command;
      // Let the test deliver this alongside the independent seat's request.
      // Keep the browser's next poll read-only while the fixture restarts the relay.
      handleClient = async () => ({ entry: null, eligible: false, seen: { status: "unknown" } });
      return { entry: null, eligible: true, seen: { status: "unknown" } };
    }
    const reply = await first.execution(command);
    if (!reply.ok) throw new Error(reply.message);
    return reply.result;
  };
  releaseClient();
  await waitFor("the actual client requests relay submission", () => !!submitCaptured);
  assert.equal(count("send"), before, "the enrolled client does not send straight to RPC");

  const alternate = await candidate(2, 0);
  assert.notEqual(submitCaptured.txId, alternate.txId);
  assert.equal((await second.execution({ ...alternate, sig: "" })).ok, false);
  const otherReceipt = await proof("submit", 2, { tx: alternate.tx, txId: alternate.txId,
    expected: 0, fingerprint: "ab".repeat(32) });
  assert.equal((await second.execution(otherReceipt)).ok, false, "unrelated receipt binding cannot claim the approval");
  const replies = await Promise.all([first.execution(submitCaptured), second.execution(alternate)]);
  assert.ok(replies.every((reply) => reply.ok), JSON.stringify({ replies: replies.map(({ code, message }) => ({ code, message })), rpcMethods }));
  assert.equal(sends.length, 1, "only one approved attempt passes the durable send barrier");
  const original = sends[0];
  assert.ok(replies.every((reply) => reply.result.entry.txId === original));
  assert.equal(replies[0].result.seen.status, "unknown", "receipt loss is not settlement");
  first.close(); first = null;
  second.close(); second = null;
  await mf.dispose();

  await start("1");
  second = await connect();
  const reload = await second.execution(await proof("read", 2));
  assert.equal(reload.result.entry.txId, original, "independent device recovers the ID after restart");
  assert.equal(reload.result.seen.status, "unknown");
  const expired = await proof("read", 2, { validUntil: Math.floor(Date.now() / 1000) - 1 });
  assert.equal((await second.execution(expired)).ok, false, "expired device proof is rejected");
  const next = await candidate(3, 1);
  assert.equal((await second.execution(next)).result.entry.txId, original);
  assert.equal(sends.length, 1, "missing status cannot release the original");
  confirmation = { slot: 10, confirmationStatus: "confirmed", err: failure };
  assert.equal((await second.execution(await proof("read", 2))).result.seen.status, "unknown");
  confirmation = { ...confirmation, confirmationStatus: "finalized" };
  assert.equal((await second.execution(await proof("read", 2))).result.seen.status, "unknown");
  archived = { slot: 11, transaction: { signatures: [original] }, meta: { err: failure } };
  assert.equal((await second.execution(await proof("read", 2))).result.seen.status, "unknown");
  assert.equal(sends.length, 1, "contradictory history does not release the attempt");

  second.close(); second = null;
  await mf.dispose();
  await start("0");
  second = await connect();
  const paused = (await second.execution(await proof("read", 2))).result;
  assert.equal(paused.entry.txId, original);
  assert.equal(paused.seen.status, "unknown");
  assert.equal(paused.eligible, false);
  assert.equal((await second.execution(await candidate(3, 1))).ok, false,
    "dispatch stays off while the original is unresolved");
  assert.deepEqual((await second.walletCommand({ ...lease, path: sessionPath })).result, { acquired: false });
  archived.slot = 10;
  const reconciled = (await second.execution(await proof("read", 2))).result;
  assert.equal(reconciled.entry.txId, original);
  assert.equal(reconciled.seen.failureCommitment, "finalized");
  assert.equal(sends.length, 1);

  second.close(); second = null;
  await mf.dispose();
  await start("1");
  second = await connect();
  first = await connect();
  loseAck = false;
  const replacement = await candidate(3, 1);
  heldAcknowledgment = Promise.withResolvers();
  const inFlight = Promise.allSettled([first.execution(replacement)]);
  await waitFor("the provider holds the replacement acknowledgment", () => sends.length === 2);
  const dispatching = (await second.execution(await proof("read", 2))).result;
  assert.equal(dispatching.entry.txId, replacement.txId);
  assert.equal(dispatching.entry.revision, 2);
  assert.equal(dispatching.entry.state, "dispatching");
  assert.equal(dispatching.seen.status, "unknown");
  assert.deepEqual(sends, [original, replacement.txId]);

  // Begin shutdown while the provider still holds the response to the recorded dispatch.
  first.close(); first = null;
  second.close(); second = null;
  const stopping = mf.dispose();
  heldAcknowledgment.resolve();
  heldAcknowledgment = null;
  await stopping;
  await start("0");
  second = await connect();
  const stillPending = (await second.execution(await proof("read", 2))).result;
  assert.equal(stillPending.entry.txId, replacement.txId);
  assert.equal(stillPending.seen.status, "unknown");
  assert.equal(stillPending.eligible, false);
  assert.equal((await second.execution(await candidate(3, 2))).ok, false);
  assert.deepEqual((await second.walletCommand({ ...lease, path: sessionPath })).result, { acquired: false });
  assert.equal(sends.length, 2, "pausing an in-flight dispatch does not send again");
  await inFlight;
  console.log("sol-execution-runtime: in-flight pause preserved the recorded payment and held both send routes");

  confirmation = { slot: 12, confirmationStatus: "finalized", err: null };
  hostedCoordination = async (options) => {
    const reply = await second.walletCommand({ ...options, op: "acquire", path: coordinationPath });
    assert.equal(reply.ok, true, `receipt coordination lease: ${reply.code ?? "unavailable"}`);
    return reply.result;
  };
  handleClient = async (walletId, command) => {
    assert.equal(walletId, gid);
    assert.equal(command.action, "read", "an already recorded payment only reconciles");
    const reply = await second.execution(command);
    assert.equal(reply.ok, true, `receipt recovery read: ${reply.code ?? "unavailable"}`);
    return reply.result;
  };
  await waitStatus(id, "sent", 45000);
  assert.ok(coordinated.includes(60_000), "the updated receipt uses the protected coordination lease");
  assert.equal(ssOf(id).txId, replacement.txId);
  assert.equal(count("send"), before, "only the relay used the synthetic submit service");

  const held = await second.execution(await proof("read", 2));
  assert.equal(held.result.entry.txId, replacement.txId);
  assert.equal(held.result.seen.status, "finalized");
  assert.equal(held.result.eligible, false, "rollback preserves read-only reconciliation");
  assert.equal(sends.length, 2);
  if (process.argv.includes("--browser")) await verifyBrowserRecovery(replacement.txId);

  second.close(); second = null;
  await mf.dispose();
  const { 1: removed, ...remainingSeats } = enrollment.seats;
  await start("0", { ...enrollment, seats: remainingSeats });
  second = await connect();
  assert.equal((await second.execution(await proof("read", 1))).ok, false, "a removed seat cannot recover the receipt");
  const retained = (await second.execution(await proof("read", 2))).result;
  assert.equal(retained.entry.txId, replacement.txId);
  assert.equal(retained.seen.status, "finalized");
  console.log("sol-execution-runtime: seat revocation retained recovery for the enrolled device");

  second.close(); second = null;
  await mf.dispose();
  await start("0", null);
  second = await connect();
  assert.deepEqual((await second.walletCommand({ ...lease, path: sessionPath })).result, { acquired: false },
    "removing enrollment keeps an already protected wallet fenced");
  assert.equal((await second.execution(await proof("read", 2))).ok, false);
  console.log("sol-execution-runtime: passed hosted authorization, concurrency, restart, status, replacement and rollback");
} finally {
  heldAcknowledgment?.resolve();
  first?.close();
  second?.close();
  await mf?.dispose();
  rmSync(directory, { recursive: true, force: true });
}
process.exit(0);
