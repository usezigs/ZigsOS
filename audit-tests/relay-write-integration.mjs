// Actual local Worker + SQLite. No existing wallet, upstream RPC, or production configuration.
import assert from "node:assert/strict";
import { disposableRelay } from "./disposable-relay.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { relayWriteKey, relayNamespace, signedRelayCommand } from "../web/relay-write-auth.js";

const server = await disposableRelay(), sockets = [];
const writeKey = await relayWriteKey(Buffer.alloc(32, 12).toString("base64url"));
const gid = await relayNamespace(writeKey), path = `groups/${gid}/meta/wallet`;
async function client() {
  const ws = new WebSocket(server.origin.replace("http:", "ws:") + "/ws?g=" + gid);
  sockets.push(ws);
  const waiting = new Map(); let id = 0;
  let resolveInit, rejectInit;
  const init = new Promise((resolve, reject) => { resolveInit = resolve; rejectInit = reject; });
  const timer = setTimeout(() => rejectInit(Error("Relay initialization timed out")), 10000);
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.type === "init") { clearTimeout(timer); resolveInit(message); }
    if (message.type === "reply") waiting.get(message.rid)?.(message);
  };
  ws.onerror = () => { clearTimeout(timer); rejectInit(Error("Local socket failed")); };
  return { init: await init, send(command) {
    return new Promise((resolve, reject) => {
      const rid = ++id, timer = setTimeout(() => { waiting.delete(rid); reject(Error("Relay command timed out")); }, 10000);
      waiting.set(rid, value => { clearTimeout(timer); waiting.delete(rid); resolve(value); });
      ws.send(JSON.stringify({ ...command, rid }));
    });
  } };
}
const http = async command => {
  const response = await fetch(`${server.origin}/api/tor-wallet/group/${gid}`, { method: command ? "POST" : "GET",
    headers: { "x-zigs-wallet": "1", ...(command ? { "content-type": "application/json" } : {}) },
    ...(command ? { body: JSON.stringify(command) } : {}) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
};
try {
  const owner = await client(), outsider = await client();
  assert.equal(owner.init.writeAuth, 1);
  const command = { op: "set", path, revision: 0, data: { synthetic: "original" } };
  assert.equal((await outsider.send(command)).code, "permission_denied");
  assert.equal((await outsider.send({ op: "register-writer", writeKey: "ab".repeat(32) })).ok, false);
  assert.equal((await owner.send({ op: "register-writer", writeKey })).ok, true);
  const signed = await signedRelayCommand(writeKey, gid, command);
  assert.equal((await owner.send(signed)).ok, true);
  assert.equal((await outsider.send(command)).code, "permission_denied");
  assert.equal((await outsider.send(signed)).code, "permission_denied", "captured authenticated payload cannot replay");
  assert.equal((await outsider.send({ ...signed, id: "ac".repeat(32) })).ok, false);
  const stale = await signedRelayCommand(writeKey, gid, { ...command, data: { synthetic: "rollback" } });
  assert.equal((await owner.send(stale)).code, "conflict");
  const next = await signedRelayCommand(writeKey, gid, { ...command, revision: 1, data: { synthetic: "updated" } });
  const races = await Promise.all([owner.send(next), outsider.send(next)]);
  assert.equal(races.filter(result => result.ok).length, 1);
  const snapshot = await client();
  assert.equal(snapshot.init.versions[path], 2);
  assert.deepEqual(snapshot.init.docs.find(doc => doc.path === path).data, { synthetic: "updated" });
  assert.equal((await http(command)).status, 400, "Tor HTTP rejects unsigned commands before dispatch");
  assert.equal((await http(signed)).body.ok, false, "Tor HTTP cannot replay a WebSocket command");
  const update = await signedRelayCommand(writeKey, gid, { ...command, op: "update", revision: 2,
    data: { synthetic: "http update" } });
  assert.equal((await http(update)).body.ok, true);
  const read = await http(null);
  assert.equal(read.body.versions[path], 3);
  assert.deepEqual(read.body.docs.find(doc => doc.path === path).data, { synthetic: "http update" });
  const lease = await signedRelayCommand(writeKey, gid, { op: "acquire", path: `groups/${gid}/meta/lease`, holder: "synthetic", ttlMs: 1000 });
  assert.equal((await owner.send(lease)).result.acquired, true);
  const claim = await signedRelayCommand(writeKey, gid, { op: "claim-broadcast", token: "dd".repeat(32) });
  assert.equal((await http(claim)).body.claimed, true);
  assert.equal((await http(claim)).body.ok, false);
  const freshClaim = await signedRelayCommand(writeKey, gid, { op: "claim-broadcast", token: "dd".repeat(32) });
  assert.equal((await http(freshClaim)).body.claimed, false);
  if (process.argv.includes("--limits")) {
    await promisify(execFile)(process.execPath, ["cf/test/limits.mjs", server.origin.replace("http:", "ws:")],
      { timeout: 30000 });
    console.log("Authenticated relay document/message, per-client write and socket limits passed");
  }
  console.log("relay-write-integration: unauthorized/corrupt/replayed/stale writes rejected; authenticated WebSocket/HTTP writes, leases, claims and reconnect recovery passed");
} finally {
  for (const ws of sockets) ws.close();
  await server.stop();
}
