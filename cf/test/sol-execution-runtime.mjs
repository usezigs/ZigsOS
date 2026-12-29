// Exercise the permanent submission boundary against the real Worker and seeded historical data.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { newSignKey, signMsg } from "../../web/chat.js";
import { relayNamespace, signedRelayCommand } from "../../web/relay-write-auth.js";
import { CLUSTERS } from "../../web/sol/clusters.js";
import { executionRelayFields, executionRelayPath } from "../../web/sol/execution-relay-protocol.js";

const { Miniflare, Log, LogLevel, convertV4MiniflareOptions } =
  createRequire(new URL("../package.json", import.meta.url))("miniflare");
const { build } = createRequire(new URL("../../web/package.json", import.meta.url))("esbuild");

async function wallet() {
  const writeKey = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
  return { writeKey, gid: await relayNamespace(writeKey) };
}

const protectedWallet = await wallet();
const protectedEmpty = await wallet();
const newWallet = await wallet();
const seat = await newSignKey();
const revokedSeat = await newSignKey();
const cluster = "devnet";
const digest = "ab".repeat(32);
const fingerprint = "cd".repeat(32);
const txId = "G".repeat(64);
const error = { InstructionError: [1, "InvalidArgument"] };
const origin = "https://wallet.example.invalid";
const directory = mkdtempSync(join(tmpdir(), "zigs-relay-boundary-"));
const rpcMethods = [];
let status = null, archived = null, mf;
const sockets = new Set();

async function rpc(request) {
  const { method, params, id } = await request.json();
  rpcMethods.push(method);
  assert.equal(new URL(request.url).pathname, "/" + cluster);
  let result;
  if (method === "getGenesisHash") result = CLUSTERS[cluster].genesis;
  else if (method === "getSignatureStatuses") {
    assert.deepEqual(params, [[txId], { searchTransactionHistory: true }]);
    result = { value: [status] };
  } else if (method === "getTransaction") {
    assert.deepEqual(params, [txId, { encoding: "json", commitment: "finalized", maxSupportedTransactionVersion: 1 }]);
    result = archived;
  } else {
    assert.fail("Only history reads may reach the RPC binding");
  }
  return Response.json({ jsonrpc: "2.0", id, result });
}

const fixture = `
export { default } from "./index.js";
import { Store } from "./index.js";
export class SeededStore extends Store {
  seed(gid, row) {
    this.sql.exec("CREATE TABLE sol_execution_scope (gid TEXT PRIMARY KEY)");
    this.sql.exec("INSERT INTO sol_execution_scope VALUES (?)", gid);
    if (!row) return;
    this.sql.exec("CREATE TABLE sol_execution_attempts (cluster TEXT, digest TEXT, revision INTEGER, txId TEXT, fingerprint TEXT, seat INTEGER, wireHash TEXT, expiry INTEGER, state TEXT, slot INTEGER, PRIMARY KEY (cluster, digest, revision))");
    this.sql.exec("INSERT INTO sol_execution_attempts VALUES (?, ?, 1, ?, ?, 1, ?, 0, 'dispatching', NULL)",
      row.cluster, row.digest, row.txId, row.fingerprint, row.fingerprint);
  }
}
`;

async function start({ bound = true, enrolledSeat = seat } = {}) {
  const enrollment = { cluster, seats: { 1: { docKey: enrolledSeat.signPk } }, approvals: { [digest]: fingerprint } };
  const options = convertV4MiniflareOptions({
    script: bundle,
    modules: true,
    compatibilityDate: "2026-09-15",
    bindings: { DEV_NO_AUTH: "1", SOL_EXECUTION_RELAY: "1",
      SOL_EXECUTION_ENROLLMENTS: JSON.stringify(Object.fromEntries(
        [protectedWallet, protectedEmpty, newWallet].map(({ gid }) => [gid, enrollment]))) },
    durableObjects: { STORE: { className: "SeededStore", useSQLite: true } },
    ...(bound ? { serviceBindings: { SOL_EXECUTION_RPC: rpc } } : {}),
    resourcePersistencePath: directory,
    log: new Log(LogLevel.NONE),
    outboundService: () => new Response(null, { status: 403 }),
  });
  options.telemetry = { enabled: false };
  mf = new Miniflare(options);
}

async function stop() {
  for (const socket of sockets) socket.close();
  sockets.clear();
  await mf?.dispose();
  mf = null;
}

async function connect({ gid, writeKey }, initialize = true) {
  const response = await mf.dispatchFetch(origin + "/ws?g=" + gid, { headers: { upgrade: "websocket" } });
  assert.equal(response.status, 101);
  const socket = response.webSocket;
  sockets.add(socket);
  const init = Promise.withResolvers();
  let rid = 0;
  const pending = new Map();
  socket.addEventListener("message", ({ data }) => {
    const reply = JSON.parse(data);
    if (reply.type === "init") init.resolve(reply);
    else if (reply.type === "reply") pending.get(reply.rid)?.(reply);
  });
  socket.accept();
  async function send(command) {
    const id = ++rid;
    const answer = Promise.withResolvers();
    pending.set(id, answer.resolve);
    socket.send(JSON.stringify({ ...command, rid: id }));
    let timer;
    try {
      return await Promise.race([answer.promise, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("No synthetic relay reply.")), 12_000);
      })]);
    } finally {
      clearTimeout(timer);
      pending.delete(id);
    }
  }
  const snapshot = await init.promise;
  assert.equal((await send({ op: "register-writer", writeKey })).ok, true);
  const command = async ({ path = "groups/" + gid, ...fields }) =>
    send(await signedRelayCommand(writeKey, gid, { ...fields, path }));
  if (initialize) assert.equal((await command({ op: "set", revision: 0, data: {} })).ok, true);
  return { snapshot, command };
}

async function request({ gid }, action = "read", signer = seat) {
  const challenge = crypto.randomUUID(), validUntil = Math.floor(Date.now() / 1000) + 20;
  const common = { action, cluster, digest, challenge, validUntil };
  const fields = action === "read" ? executionRelayFields(common)
    : { cluster, digest, expected: 1, fingerprint, txId, validUntil };
  const text = JSON.stringify(["zigs-doc-v1", gid, executionRelayPath(action, digest, challenge), 1, fields]);
  return { ...common, ...fields, op: "sol-execution", by: 1, sig: await signMsg(signer.signSk, text),
    ...(action === "submit" ? { tx: "synthetic-retired-command" } : {}) };
}

function legacyLease({ gid }) {
  return { op: "acquire", path: "groups/" + gid + "/solsessions/" + "ab".repeat(16),
    holder: "synthetic-client", ttlMs: 60_000 };
}

const { outputFiles } = await build({ stdin: { contents: fixture, sourcefile: "seeded-worker.js",
  resolveDir: fileURLToPath(new URL("../src/", import.meta.url)) },
  bundle: true, write: false, format: "esm", platform: "browser", target: "es2024",
  external: ["cloudflare:workers"], logLevel: "silent" });
const bundle = outputFiles[0].text;

try {
  await start();
  const states = await mf.getDurableObjectNamespace("STORE");
  await states.get(states.idFromName("g:" + protectedWallet.gid)).seed(protectedWallet.gid, { cluster, digest, txId, fingerprint });
  await states.get(states.idFromName("g:" + protectedEmpty.gid)).seed(protectedEmpty.gid, null);
  const fresh = await connect(newWallet);
  assert.equal(fresh.snapshot.executionRelay, undefined, "stale config cannot enroll a new wallet");
  assert.deepEqual((await fresh.command(legacyLease(newWallet))).result, { acquired: true });
  assert.equal((await fresh.command(await request(newWallet))).code, "permission_denied");

  const guarded = await connect(protectedWallet);
  assert.equal(guarded.snapshot.executionRelay, 1);
  const blocked = await guarded.command(legacyLease(protectedWallet));
  assert.deepEqual(blocked.result, { acquired: false });
  assert.equal(blocked.executionRelay, 1);
  assert.equal((await guarded.command(await request(protectedWallet, "submit"))).code, "permission_denied");
  assert.deepEqual(rpcMethods, [], "even stale dispatch configuration cannot send to RPC");

  const empty = await connect(protectedEmpty);
  assert.equal(empty.snapshot.executionRelay, 1);
  assert.deepEqual((await empty.command(legacyLease(protectedEmpty))).result, { acquired: false });
  assert.deepEqual((await empty.command(await request(protectedEmpty))).result,
    { entry: null, eligible: false, seen: { status: "unknown" } });

  const pending = (await guarded.command(await request(protectedWallet))).result;
  assert.equal(pending.entry.txId, txId);
  assert.equal(pending.entry.state, "dispatching");
  assert.equal(pending.eligible, false);
  assert.equal(pending.seen.status, "unknown");

  status = { slot: 10, confirmationStatus: "finalized", err: error };
  archived = { slot: 11, transaction: { signatures: [txId] }, meta: { err: error } };
  assert.equal((await guarded.command(await request(protectedWallet))).result.seen.status, "unknown");
  archived.slot = 10;
  const failed = (await guarded.command(await request(protectedWallet))).result;
  assert.equal(failed.seen.failureCommitment, "finalized");
  assert.equal(failed.eligible, false);
  assert.equal((await guarded.command(await request(protectedWallet, "submit"))).code, "permission_denied");
  assert.ok(rpcMethods.every(method => ["getGenesisHash", "getSignatureStatuses", "getTransaction"].includes(method)));
  await stop();

  await start({ bound: false, enrolledSeat: revokedSeat });
  const restarted = await connect(protectedWallet, false);
  assert.equal(restarted.snapshot.executionRelay, 1);
  assert.equal((await restarted.command(await request(protectedWallet))).code, "permission_denied");
  const retained = (await restarted.command(await request(protectedWallet, "read", revokedSeat))).result;
  assert.equal(retained.entry.txId, txId);
  assert.equal(retained.entry.state, "failed");
  assert.equal(retained.eligible, false);
  assert.deepEqual((await restarted.command(legacyLease(protectedWallet))).result, { acquired: false });
  console.log("relay boundary: stale config cannot enable submission, historical records stay recoverable");
} finally {
  await stop();
  rmSync(directory, { recursive: true, force: true });
}
