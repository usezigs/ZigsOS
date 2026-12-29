import assert from "node:assert/strict";
import test from "node:test";
import { createCardLasoCredentials } from "../src/card-laso-credentials.js";
import { base58 } from "../../web/sol/docs.js";

const payer = base58(Buffer.alloc(32, 19).toString("hex"));
const otherPayer = base58(Buffer.alloc(32, 20).toString("hex"));
const flipIndex = [...payer].findIndex((char, i) => i > 2 && /[abcdefghjkmnpqrstuvwxyz]/i.test(char));
const flipped = payer[flipIndex] === payer[flipIndex].toLowerCase() ? payer[flipIndex].toUpperCase() : payer[flipIndex].toLowerCase();
const caseCollision = payer.slice(0, flipIndex) + flipped + payer.slice(flipIndex + 1);
const owner = { ownerId: "owner:example", sessionId: "session:one" };
const other = { ownerId: "owner:second", sessionId: "session:two" };
const now = 1_800_000_000_000;
const initial = { user_id: payer, auth: { id_token: "sample.initial.signature",
  refresh_token: "synthetic-refresh-initial", expires_in: "3600" } };
const rotated = { user_id: payer.toLowerCase(), id_token: "sample.rotation.signature",
  refresh_token: "synthetic-refresh-rotated", expires_in: 3600 };

async function fixture(secondPayer = otherPayer) {
  let records = new Map(), queue = Promise.resolve();
  const storage = { transaction(run) {
    const turn = queue.then(async () => {
      const draft = new Map(records);
      const result = await run({ get: (key) => draft.get(key), put: (key, value) => draft.set(key, value) });
      records = draft;
      return result;
    });
    queue = turn.catch(() => {});
    return turn;
  } };
  const encode = new TextEncoder();
  const aes = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const codec = {
    async seal(context, plaintext) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encode.encode(context) }, aes, encode.encode(plaintext));
      return JSON.stringify([Buffer.from(iv).toString("base64url"), Buffer.from(ciphertext).toString("base64url")]);
    },
    async open(context, sealed) {
      const [iv, ciphertext] = JSON.parse(sealed).map((text) => Buffer.from(text, "base64url"));
      const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: encode.encode(context) }, aes, ciphertext);
      return new TextDecoder().decode(data);
    },
  };
  const ownership = { async getLink(session) {
    if (session === owner) return { ownerId: owner.ownerId, payer };
    if (session === other) return { ownerId: other.ownerId, payer: secondPayer };
    return null;
  } };
  return { credentials: createCardLasoCredentials({ storage, codec, ownership, now: () => now }), records: () => records };
}

test("credential pairs persist encrypted and can only be retrieved internally for the verified payer", async () => {
  const { credentials, records } = await fixture();
  assert.equal(await credentials.readForService(owner, payer), null);
  await assert.rejects(credentials.readForService(null, payer), /card wallet/);
  await assert.rejects(credentials.readForService(other, payer), /card wallet/);
  for (const response of [
    { ...initial, user_id: otherPayer.toLowerCase() },
    { ...initial, user_id: caseCollision },
    { ...initial, auth: { ...initial.auth, id_token: "contains spaces" } },
    { ...initial, auth: { ...initial.auth, refresh_token: "" } },
    { ...initial, auth: { ...initial.auth, expires_in: -1 } },
  ]) await assert.rejects(credentials.save(owner, { payer, response, expectedVersion: 0 }), /card wallet/);
  assert.deepEqual(await credentials.save(owner, { payer, response: initial, expectedVersion: 0 }),
    { version: 1, expiresAt: now + 3_600_000 });
  const stored = await credentials.readForService(owner, payer);
  assert.ok(stored.idToken === initial.auth.id_token && stored.refreshToken === initial.auth.refresh_token);
  assert.equal(records().size, 1);
  for (const [key, ciphertext] of records()) {
    assert.ok(![initial.auth.id_token, initial.auth.refresh_token, owner.ownerId, payer]
      .some((value) => key.includes(value) || ciphertext.includes(value)));
  }
});

test("two competing refresh results cannot both replace the same stored version", async () => {
  const { credentials } = await fixture();
  await credentials.save(owner, { payer, response: initial, expectedVersion: 0 });
  const outcomes = await Promise.allSettled([
    credentials.save(owner, { payer, response: rotated, expectedVersion: 1 }),
    credentials.save(owner, { payer, response: initial, expectedVersion: 1 }),
  ]);
  assert.equal(outcomes.filter(({ status }) => status === "fulfilled").length, 1);
  const current = await credentials.readForService(owner, payer);
  assert.equal(current.version, 2);
  const winner = outcomes[0].status === "fulfilled" ? rotated : initial.auth;
  assert.ok(current.idToken === winner.id_token && current.refreshToken === winner.refresh_token);
  await assert.rejects(credentials.save(owner, { payer, response: initial, expectedVersion: 1 }), /already changed/);
});

test("case folding the issuer account identifier cannot make a second exact payer share credentials", async () => {
  assert.notEqual(caseCollision, payer);
  assert.equal(caseCollision.toLowerCase(), payer.toLowerCase());
  const { credentials } = await fixture(caseCollision);
  await credentials.save(owner, { payer, response: initial, expectedVersion: 0 });
  await assert.rejects(credentials.readForService(other, caseCollision), /protected Laso credentials/);
  await assert.rejects(credentials.save(other, { payer: caseCollision, response: initial, expectedVersion: 0 }), /card wallet/);
  await assert.rejects(credentials.save(other, { payer: caseCollision,
    response: { ...initial, user_id: caseCollision.toLowerCase() }, expectedVersion: 0 }), /protected Laso credentials/);
  assert.equal((await credentials.readForService(owner, payer)).version, 1);
});
