// Candidate authorization protocol, exercised with real WebCrypto and SQLite; no network.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { RelayWriteAuth } from "../src/relay-write-auth.js";
import { relayWriteKey, relayNamespace, signedRelayCommand } from "../../web/relay-write-auth.js";

function store() {
  const db = new DatabaseSync(":memory:");
  const sql = { exec(text, ...values) {
    const query = db.prepare(text);
    const rows = query.columns().length ? query.all(...values) : (query.run(...values), []);
    return { toArray: () => rows, one: () => { assert.equal(rows.length, 1); return rows[0]; } };
  } };
  sql.exec("CREATE TABLE docs (path TEXT PRIMARY KEY, data TEXT)");
  const storage = { sql, transactionSync(fn) {
    db.exec("BEGIN IMMEDIATE");
    try { const result = fn(); db.exec("COMMIT"); return result; }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  } };
  return { db, sql, storage, auth: new RelayWriteAuth(storage) };
}
const now = 1800000000000;
const secret = Buffer.alloc(32, 7).toString("base64url");
const writeKey = await relayWriteKey(secret), gid = await relayNamespace(writeKey);
assert.notEqual(writeKey, Buffer.alloc(32, 7).toString("hex"), "write key is separate from decryption material");
assert.equal(await relayWriteKey(secret), writeKey, "deterministic restoration");
assert.notEqual(await relayWriteKey(Buffer.alloc(32, 8).toString("base64url")), writeKey);
const s = store();
let mutations = 0;
const mutate = command => { mutations++; s.sql.exec("INSERT OR REPLACE INTO docs VALUES (?, ?)", command.path, JSON.stringify(command.data)); };
const command = { op: "set", path: `groups/${gid}/meta/wallet`, revision: 0, data: { synthetic: true } };
const signed = await signedRelayCommand(writeKey, gid, command, now);
await assert.rejects(s.auth.apply(gid, signed, mutate, now));
await assert.rejects(s.auth.register(gid, "ab".repeat(32)));
await s.auth.register(gid, writeKey);
await s.auth.register(gid, writeKey);
await assert.rejects(s.auth.apply(gid, command, mutate, now), "namespace knowledge alone grants no mutation");
for (const field of ["id", "mac", "body", "expires"]) {
  const bad = structuredClone(signed);
  bad[field] = field === "expires" ? bad[field] + 1 : bad[field] + "0";
  await assert.rejects(s.auth.apply(gid, bad, mutate, now), `tampered ${field}`);
}
await assert.rejects(s.auth.apply("aa".repeat(10), signed, mutate, now), "cross-namespace replay");
await assert.rejects(s.auth.apply(gid, signed, mutate, now + 61000), "expired request");
assert.equal(mutations, 0);
await s.auth.apply(gid, signed, mutate, now);
assert.equal(mutations, 1);
await assert.rejects(s.auth.apply(gid, signed, mutate, now), "same-session replay");
await assert.rejects(new RelayWriteAuth(s.storage).apply(gid, signed, mutate, now), "replay after server reconstruction");
const duplicate = await signedRelayCommand(writeKey, gid, command, now);
await assert.rejects(s.auth.apply(gid, duplicate, mutate, now), { code: "conflict" }, "stale authorized writes cannot roll back a newer document");
const fresh = () => ({ ...command, revision: s.auth.revision(command.path) });
const concurrent = await signedRelayCommand(writeKey, gid, fresh(), now);
const races = await Promise.allSettled([s.auth.apply(gid, concurrent, mutate, now), s.auth.apply(gid, concurrent, mutate, now)]);
assert.equal(races.filter(r => r.status === "fulfilled").length, 1, "concurrent replay mutates only once");
const failed = await signedRelayCommand(writeKey, gid, fresh(), now);
await assert.rejects(s.auth.apply(gid, failed, () => { throw Error("synthetic storage failure"); }, now));
await s.auth.apply(gid, failed, mutate, now);
for (const op of ["update", "acquire", "claim-broadcast"]) {
  const envelope = await signedRelayCommand(writeKey, gid, { ...fresh(), op }, now);
  await s.auth.apply(gid, envelope, value => assert.equal(value.op, op), now);
}
const other = store();
other.sql.exec("INSERT INTO docs VALUES (?, ?)", `groups/${gid}`, "{}");
await assert.rejects(other.auth.register(gid, writeKey), "legacy records cannot be claimed by the first registering client");
assert.equal(other.sql.exec("SELECT * FROM relay_auth").toArray().length, 0);
const legacy = "ac".repeat(10);
other.auth.pinLegacy(legacy, writeKey); // Only the operator-controlled binding calls this.
await other.auth.register(legacy, writeKey);
const migrated = await signedRelayCommand(writeKey, legacy, { op: "update", path: `groups/${legacy}`,
  revision: 0, data: { synthetic: "migrated" } }, now);
await other.auth.apply(legacy, migrated, () => {}, now);
assert.equal(other.auth.revision(`groups/${legacy}`), 1);
assert.throws(() => other.auth.pinLegacy(legacy, "ab".repeat(32)), "migration never silently rotates an established key");
await assert.rejects(other.auth.apply(legacy, { op: "update", path: `groups/${legacy}` }, () => {}, now));
s.db.close(); other.db.close();
console.log("relay-write-auth: passed key separation, registration, unauthorized mutation, tampering, namespace/expiry, durable/concurrent replay, rollback and legacy takeover checks");
