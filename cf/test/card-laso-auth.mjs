import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CARD_SOLANA_CHAIN, lasoCardSignIn, lasoCardSignInHeader } from "../../web/card-laso-signin.js";
import { base58 } from "../../web/sol/docs.js";
import * as sol from "../../web/sol/wasm/sol_wasm.js";
import { createLasoCardAuth, LasoCardAuthError } from "../src/card-laso-auth.js";
import { createCardLasoCredentials } from "../src/card-laso-credentials.js";

sol.initSync({ module: readFileSync(new URL("../../web/sol/wasm/sol_wasm_bg.wasm", import.meta.url)) });
const START = Date.UTC(2029, 2, 20);
const text = new TextEncoder();
const session = { ownerId: "card-owner", sessionId: "example-session" };
const freshSession = { ...session, sessionId: "example-new-session" };
const other = { ownerId: "other-owner", sessionId: "example-other-session" };
const storedIdToken = "sample.id.signature";
const storedRefreshToken = "sample-refresh-token";
const encoded = (value) => Buffer.from(JSON.stringify(value)).toString("base64");

async function freshKey() {
  const pair = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
  const payer = base58(Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("hex"));
  return { payer, privateKey: pair.privateKey };
}

async function fixture({ provider } = {}) {
  const [wallet, otherWallet, aes] = await Promise.all([freshKey(), freshKey(),
    crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])]);
  let records = new Map(), queue = Promise.resolve(), now = START, n = 0;
  const requests = [];
  const storage = { transaction(run) {
    const turn = queue.then(async () => {
      const draft = new Map(records);
      const result = await run({ get: (key) => structuredClone(draft.get(key)),
        put: (key, value) => draft.set(key, structuredClone(value)), delete: (key) => draft.delete(key) });
      records = draft;
      return result;
    });
    queue = turn.catch(() => {});
    return turn;
  } };
  const codec = {
    async seal(context, plain) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: text.encode(context) }, aes, text.encode(plain));
      return { iv, ciphertext };
    },
    async open(context, sealed) {
      const { iv, ciphertext } = sealed;
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: text.encode(context) }, aes, ciphertext);
      return new TextDecoder().decode(plain);
    },
  };
  const ownership = { async getLink(current) {
    if (current === session || current === freshSession) return { ownerId: session.ownerId, payer: wallet.payer };
    if (current === other) return { ownerId: other.ownerId, payer: otherWallet.payer };
    return null;
  } };
  const credentials = createCardLasoCredentials({ storage, codec, ownership, now: () => now });
  const auth = createLasoCardAuth({ ownership, credentials, storage, codec,
    verifyWalletSignatureStrict: sol.sol_fee_verify, now: () => now,
    fetchFn: async (url, options) => {
      const signed = !!options.headers["SIGN-IN-WITH-X"];
      requests.push({ url, options, signed });
      const ready = { user_id: wallet.payer, auth: { id_token: storedIdToken,
        refresh_token: storedRefreshToken, expires_in: "3600" } };
      const info = { domain: "laso.finance", uri: "https://laso.finance/auth", version: "1",
        nonce: `example${String(++n).padStart(8, "0")}`, statement: "Sign in to Laso Finance",
        resources: ["https://laso.finance/auth"], issuedAt: new Date(now).toISOString(),
        expirationTime: new Date(now + 300_000).toISOString() };
      const envelope = { x402Version: 2, accepts: [], extensions: { "sign-in-with-x": { info,
        supportedChains: [{ chainId: "eip155:8453", type: "eip191" }, { chainId: CARD_SOLANA_CHAIN, type: "ed25519" }],
        schema: { title: "Example" } } } };
      if (provider) return provider({ signed, ready, envelope });
      return signed ? Response.json(ready) : Response.json({}, { status: 402,
        headers: { "payment-required": encoded(envelope) } });
    },
  });
  return { auth, credentials, wallet, otherWallet, requests, records: () => new Map(records), advance: (ms) => { now += ms; },
    async sign(challenge, signingWallet = wallet, claimedPayer = wallet.payer) {
      const { fields, message } = lasoCardSignIn(challenge, claimedPayer, now);
      const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", signingWallet.privateKey, text.encode(message)));
      return lasoCardSignInHeader(fields, signature);
    },
  };
}

const fails = (code) => (error) => error instanceof LasoCardAuthError && error.code === code
  && !error.message.includes(storedIdToken) && !error.message.includes(storedRefreshToken) && error.cause === undefined;

test("normalizes the unsigned challenge, verifies real synthetic Ed25519 proof and safely stores credentials once", async () => {
  const f = await fixture();
  await assert.rejects(f.auth.begin({ ...session }), fails("scope"));
  const pending = await f.auth.begin(session);
  assert.equal(pending.expiresAt, START + 300_000);
  assert.deepEqual(pending.challenge.supportedChains, [{ chainId: CARD_SOLANA_CHAIN, type: "ed25519" }]);
  assert.equal(pending.challenge.schema, undefined);
  assert.equal(f.records().size, 1);
  const [{ url, options }] = f.requests;
  assert.equal(url, "https://laso.finance/auth");
  assert.equal(options.method, "GET");
  assert.equal(options.redirect, "error");
  assert.equal(options.credentials, "omit");
  assert.equal(options.cache, "no-store");
  assert.equal(options.referrerPolicy, "no-referrer");
  assert.ok(options.signal instanceof AbortSignal);
  assert.deepEqual(options.headers, { accept: "application/json" });
  const header = await f.sign(pending.challenge);
  const result = await Promise.allSettled([f.auth.exchange(session, header), f.auth.exchange(session, header)]);
  assert.equal(result.filter((item) => item.status === "fulfilled").length, 1);
  assert.deepEqual(result.find((item) => item.status === "fulfilled").value, { version: 1, expiresAt: START + 3600_000 });
  assert.ok(fails("challenge")(result.find((item) => item.status === "rejected").reason));
  assert.equal(f.requests.filter((request) => request.signed).length, 1);
  assert.deepEqual(f.requests[1].options.headers, { accept: "application/json", "SIGN-IN-WITH-X": header });
  assert.equal((await f.credentials.readForService(session, f.wallet.payer)).version, 1);
  const next = await f.auth.begin(session);
  assert.equal((await f.auth.exchange(session, await f.sign(next.challenge))).version, 2);
  assert.equal(f.records().size, 1);
  for (const [key, sealed] of f.records()) {
    assert.ok(![storedIdToken, storedRefreshToken, session.ownerId, f.wallet.payer]
      .some((value) => key.includes(value) || JSON.stringify(sealed).includes(value)));
  }
});

test("also accepts lowercased user_id for backwards compatibility while rejecting other case", async () => {
  const f = await fixture({ provider: ({ signed, ready, envelope }) => signed
    ? Response.json({ ...ready, user_id: ready.user_id.toLowerCase() })
    : Response.json({}, { status: 402, headers: { "payment-required": encoded(envelope) } }) });
  const pending = await f.auth.begin(session);
  assert.equal((await f.auth.exchange(session, await f.sign(pending.challenge))).version, 1);
});

test("defends the exact payer, session, nonce, message and age before outbound signed requests", async () => {
  const f = await fixture();
  const initial = await f.auth.begin(session);
  const header = await f.sign(initial.challenge);
  await assert.rejects(f.auth.exchange(freshSession, header), fails("challenge"));
  await assert.rejects(f.auth.exchange(other, header), fails("challenge"));
  await assert.rejects(f.auth.exchange(session, await f.sign(initial.challenge, f.otherWallet)), fails("challenge"));
  const proof = JSON.parse(Buffer.from(header, "base64"));
  await assert.rejects(f.auth.exchange(session, encoded({ ...proof, uri: "https://example.invalid/" })), fails("challenge"));
  await assert.rejects(f.auth.exchange(session, encoded({ ...proof, extra: "unexpected" })), fails("challenge"));
  const newer = await f.auth.begin(session);
  await assert.rejects(f.auth.exchange(session, header), fails("challenge"));
  const newHeader = await f.sign(newer.challenge);
  f.advance(300_000);
  await assert.rejects(f.auth.exchange(session, newHeader), fails("challenge"));
  assert.equal(f.requests.filter((request) => request.signed).length, 0);
});

test("does not retry failed proofs or expose a malformed, oversized or redirected provider response", async () => {
  for (const [reply, expected] of [
    [() => Response.json({ error: storedIdToken }, { status: 402 }), "challenge"],
    [() => Response.redirect("https://example.invalid/"), "unavailable"],
    [() => { throw new Error(storedRefreshToken); }, "unavailable"],
    [(success) => Response.json({ ...success, user_id: "different-wallet" }), "credentials"],
    [(success) => Response.json(success, { headers: { "content-length": "65537" } }), "credentials"],
    [() => new Response(storedRefreshToken, { headers: { "content-type": "application/json" } }), "credentials"],
    [() => new Response(new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(32_769)); } }),
      { headers: { "content-type": "application/json" } }), "credentials"],
  ]) {
    const f = await fixture({ provider: ({ signed, ready, envelope }) => signed ? reply(ready)
      : Response.json({}, { status: 402, headers: { "payment-required": encoded(envelope) } }) });
    const pending = await f.auth.begin(session);
    const header = await f.sign(pending.challenge);
    await assert.rejects(f.auth.exchange(session, header), fails(expected));
    await assert.rejects(f.auth.exchange(session, header), fails("challenge"));
    assert.equal(f.requests.filter((request) => request.signed).length, 1);
    assert.equal(await f.credentials.readForService(session, f.wallet.payer), null);
  }
});

test("rejects an unsigned challenge that is cached, malformed or addressed elsewhere", async () => {
  for (const changed of [
    (envelope) => ({ age: "10", "payment-required": encoded(envelope) }),
    () => ({ "payment-required": "not-base64" }),
    (envelope) => {
      envelope.extensions["sign-in-with-x"].info.domain = "example.invalid";
      return { "payment-required": encoded(envelope) };
    },
  ]) {
    const f = await fixture({ provider: ({ envelope }) => Response.json({}, { status: 402, headers: changed(envelope) }) });
    await assert.rejects(f.auth.begin(session), fails("challenge"));
    assert.equal(f.records().size, 0);
  }
});
