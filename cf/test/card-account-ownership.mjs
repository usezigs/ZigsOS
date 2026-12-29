import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createCardAccountOwnership } from "../src/card-account-ownership.js";
import { cardAccountLinkMessage } from "../../web/card-account-link.js";
import { base58 } from "../../web/sol/docs.js";
import * as sol from "../../web/sol/wasm/sol_wasm.js";

sol.initSync({ module: readFileSync(new URL("../../web/sol/wasm/sol_wasm_bg.wasm", import.meta.url)) });

const clockStart = 1_800_000_000_000;
const audience = "https://wallet.example.invalid";
const owner = { ownerId: "owner:example", sessionId: "session:one" };
const other = { ownerId: "owner:second", sessionId: "session:two" };
const recovered = { ...owner, sessionId: "session:restored" };
const target = "card:example";
const bytes = new TextEncoder();

function testStorage() {
  let records = new Map(), queue = Promise.resolve(), failPayerWrite = false;
  return {
    records: () => new Map(records),
    failNextBinding: () => { failPayerWrite = true; },
    transaction(run) {
      const turn = queue.then(async () => {
        const draft = new Map(records);
        const result = await run({ get: (key) => draft.get(key), delete: (key) => draft.delete(key),
          put(key, value) {
            if (failPayerWrite && key.includes(":payer:")) {
              failPayerWrite = false;
              throw new Error("Synthetic write failure.");
            }
            draft.set(key, value);
          },
        });
        records = draft;
        return result;
      });
      queue = turn.catch(() => {});
      return turn;
    },
  };
}

async function testCodec() {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  return {
    async seal(context, text) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const box = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: bytes.encode(context) }, key, bytes.encode(text));
      return JSON.stringify([Buffer.from(iv).toString("base64url"), Buffer.from(box).toString("base64url")]);
    },
    async open(context, sealed) {
      const [iv, box] = JSON.parse(sealed).map((field) => Buffer.from(field, "base64url"));
      const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: bytes.encode(context) }, key, box);
      return new TextDecoder().decode(clear);
    },
  };
}

async function signer() {
  const pair = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
  const payer = base58(Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("hex"));
  return {
    payer,
    async proof(challenge) {
      const signature = await crypto.subtle.sign("Ed25519", pair.privateKey, bytes.encode(cardAccountLinkMessage(challenge)));
      return { nonce: challenge.nonce, signature: Buffer.from(signature).toString("base64url") };
    },
  };
}

async function link(service, session, wallet) {
  const challenge = await service.beginLink(session, wallet.payer);
  return service.completeLink(session, await wallet.proof(challenge));
}

async function fixture({ reveal = false } = {}) {
  let now = clockStart, active = true;
  const storage = testStorage(), codec = await testCodec(), grants = [];
  const wiring = reveal ? {
    canRevealCard: ({ ownerId, cardId }) => active && ownerId === owner.ownerId && cardId === target,
    verifyRevealAssertion: (input) => {
      grants.push(input);
      return input.assertion.verified === true && input.assertion.challenge === input.challenge;
    },
  } : {};
  return {
    service: createCardAccountOwnership({ storage, codec, audience, now: () => now,
      verifyWalletSignatureStrict: sol.sol_fee_verify, ...wiring }), storage, grants,
    advance: (ms) => { now += ms; }, revoke: () => { active = false; },
  };
}

test("owner link rejects an invalid payer key through the strict Solana verifier", async () => {
  const { service } = await fixture();
  const wallet = await signer(), invalidPayer = base58("00".repeat(32));
  const challenge = await service.beginLink(owner, invalidPayer);
  await assert.rejects(service.completeLink(owner, await wallet.proof(challenge)), /proof could not be verified/i);
  assert.equal(await service.getLink(owner), null);
});

test("wallet proof is bound to the challenge, audience, payer, owner session and one use", async () => {
  const { service, storage } = await fixture(), wallet = await signer();
  assert.equal(await service.getLink(owner), null);
  await assert.rejects(service.beginLink(null, wallet.payer), /sign in/i);
  const challenge = await service.beginLink(owner, wallet.payer);
  assert.deepEqual(Object.keys(challenge), ["audience", "binding", "payer", "nonce", "expiresAt"]);
  assert.equal(challenge.expiresAt, clockStart + 300_000);
  const proof = await wallet.proof(challenge);
  await assert.rejects(service.completeLink(recovered, proof), /proof could not be verified/i);
  await assert.rejects(service.completeLink(other, proof), /proof could not be verified/i);
  await assert.rejects(service.completeLink(owner, await wallet.proof({ ...challenge, audience: "https://other.example.invalid" })), /proof could not be verified/i);
  const secondSigner = await signer();
  await assert.rejects(service.completeLink(owner, await secondSigner.proof(challenge)), /proof could not be verified/i);
  const expected = { ownerId: owner.ownerId, payer: wallet.payer, linkedAt: clockStart };
  assert.deepEqual(await service.completeLink(owner, proof), expected);
  await assert.rejects(service.completeLink(owner, proof), /proof could not be verified/i);
  assert.deepEqual(await service.getLink(owner), expected);
  assert.equal(await service.getLink(other), null);
  assert.equal(storage.records().size, 2);
  for (const [key, ciphertext] of storage.records()) {
    assert.ok(![owner.ownerId, owner.sessionId, wallet.payer, proof.signature]
      .some((value) => key.includes(value) || ciphertext.includes(value)));
  }
});

test("the global registry allows one winner, and recovery uses the original payer address", async () => {
  const { service, advance } = await fixture(), wallet = await signer();
  const [first, second] = await Promise.all([service.beginLink(owner, wallet.payer), service.beginLink(other, wallet.payer)]);
  const [firstProof, secondProof] = await Promise.all([wallet.proof(first), wallet.proof(second)]);
  const outcomes = await Promise.allSettled([service.completeLink(owner, firstProof), service.completeLink(other, secondProof)]);
  assert.equal(outcomes.filter(({ status }) => status === "fulfilled").length, 1);
  const [winner, loser] = outcomes[0].status === "fulfilled" ? [owner, other] : [other, owner];
  assert.equal((await service.getLink(winner)).payer, wallet.payer);
  assert.equal(await service.getLink(loser), null);
  await assert.rejects(service.beginLink(loser, wallet.payer), /original card wallet/);
  await assert.rejects(service.beginLink(winner, (await signer()).payer), /original card wallet/);
  advance(1000);
  const restoreSession = { ...winner, sessionId: "session:restored" };
  assert.deepEqual(await link(service, restoreSession, wallet), await service.getLink(winner));
});

test("a failed binding write rolls back both indexes and expired or replaced challenges fail", async () => {
  const { service, storage, advance } = await fixture(), wallet = await signer();
  const replaced = await service.beginLink(owner, wallet.payer);
  const original = await service.beginLink(owner, wallet.payer);
  await assert.rejects(service.completeLink(owner, await wallet.proof(replaced)), /proof could not be verified/i);
  const proof = await wallet.proof(original);
  storage.failNextBinding();
  await assert.rejects(service.completeLink(owner, proof), /synthetic write failure/i);
  assert.equal(await service.getLink(owner), null);
  assert.equal(storage.records().size, 1);
  advance(300_000);
  await assert.rejects(service.completeLink(owner, proof), /proof could not be verified/i);
  await link(service, owner, wallet);
  assert.equal((await service.getLink(owner)).payer, wallet.payer);
});

test("card details need a server-verified fresh assertion and a one-use grant scoped to the owner, session and card", async () => {
  const { service, grants } = await fixture({ reveal: true }), wallet = await signer();
  await link(service, owner, wallet);
  await assert.rejects(service.beginReveal(other, target), /fresh verification/);
  await assert.rejects(service.beginReveal(owner, "card:different"), /fresh verification/);
  const challenge = await service.beginReveal(owner, target);
  const check = { nonce: challenge.nonce, assertion: { verified: true, challenge: challenge.nonce } };
  await assert.rejects(service.authorizeReveal(recovered, check), /fresh verification/);
  await assert.rejects(service.authorizeReveal(owner, { ...check, assertion: { verified: true } }), /fresh verification/);
  const grant = await service.authorizeReveal(owner, check);
  assert.deepEqual(grants.at(-1), { ...owner, payer: wallet.payer, audience, cardId: target,
    challenge: challenge.nonce, assertion: check.assertion });
  await assert.rejects(service.authorizeReveal(owner, check), /fresh verification/);
  await assert.rejects(service.consumeReveal(recovered, grant), /fresh verification/);
  await assert.rejects(service.consumeReveal(owner, { ...grant, cardId: "card:different" }), /fresh verification/);
  const outcomes = await Promise.allSettled([service.consumeReveal(owner, grant), service.consumeReveal(owner, grant)]);
  assert.deepEqual(outcomes.find(({ status }) => status === "fulfilled")?.value, { ...owner, payer: wallet.payer, cardId: target });
  assert.equal(outcomes.filter(({ status }) => status === "fulfilled").length, 1);
});

test("verification expires and card access is checked again before granting or consuming a reveal", async () => {
  const { service, advance, revoke } = await fixture({ reveal: true });
  await link(service, owner, await signer());
  const approve = async ({ nonce }) => service.authorizeReveal(owner, { nonce, assertion: { verified: true, challenge: nonce } });
  const expiredChallenge = await service.beginReveal(owner, target);
  advance(120_000);
  await assert.rejects(approve(expiredChallenge), /fresh verification/);
  const expiredGrant = await approve(await service.beginReveal(owner, target));
  advance(30_000);
  await assert.rejects(service.consumeReveal(owner, expiredGrant), /fresh verification/);
  const revokedGrant = await approve(await service.beginReveal(owner, target));
  const revokedChallenge = await service.beginReveal(recovered, target);
  revoke();
  await assert.rejects(service.consumeReveal(owner, revokedGrant), /fresh verification/);
  await assert.rejects(service.authorizeReveal(recovered, { nonce: revokedChallenge.nonce,
    assertion: { verified: true, challenge: revokedChallenge.nonce } }), /fresh verification/);
});
