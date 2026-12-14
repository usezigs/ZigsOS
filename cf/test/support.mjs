import assert from "node:assert/strict";
import {
  cleanReplyText, extractThreadId, handleSupportStorage,
  isAuthorizedSupportWebhook, supportRoute,
} from "../src/support.js";

function makeEnv(extra = {}) {
  const buckets = new Map();
  const STORE = {
    idFromName: (name) => name,
    get(id) {
      if (!buckets.has(id)) {
        const mem = new Map();
        buckets.set(id, {
          get: async (k) => mem.get(k),
          put: async (k, v) => { mem.set(k, v); },
        });
      }
      const storage = buckets.get(id);
      return { supportRequest: (op, payload) => handleSupportStorage(storage, op, payload) };
    },
  };
  return { STORE, ...extra };
}

const TID = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
const TOK = "11223344556677889900aabbccddeeff0011223344556677";

// 1. Clean reply extraction and thread id parsing
assert.equal(extractThreadId({ to: "reply+" + TID + "@zigs.app" }), TID);
assert.equal(extractThreadId({ subject: "Re: [Zigs Support #" + TID + "] Help" }), TID);
assert.equal(cleanReplyText("We fixed it!\n\nOn Mon, Support wrote:\n> old text"), "We fixed it!");
console.log("ok  thread ID extraction and quoted-reply stripping");

// 2. User posts message (unconfigured email), then Resend-configured email, then wrong token fails
{
  const env = makeEnv({
    SUPPORT_WEBHOOK_SECRET: "hook-secret-123",
  });
  const req1 = new Request("https://app.zigs.app/api/support/message", {
    method: "POST",
    headers: { "content-type": "application/json", "x-zigs-support-token": TOK },
    body: JSON.stringify({ threadId: TID, text: "Need help with backup", walletLabel: "Main" }),
  });
  const res1 = await supportRoute(req1, env, new URL(req1.url));
  assert.equal(res1.status, 200);
  const body1 = await res1.json();
  assert.equal(body1.configured, false);
  assert.equal(body1.delivered, false);
  assert.equal(body1.messages.length, 1);

  // Wrong token cannot read the thread
  const badRead = new Request("https://app.zigs.app/api/support/thread?thread=" + TID, {
    headers: { "x-zigs-support-token": "ff".repeat(24) },
  });
  assert.equal((await supportRoute(badRead, env, new URL(badRead.url))).status, 403);

  // Outbound email sends via Resend when configured
  const sent = [];
  const fakeFetch = async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body), auth: init.headers.authorization });
    return new Response(JSON.stringify({ id: "em_1" }), { status: 200 });
  };
  const mailEnv = {
    ...env,
    RESEND_API_KEY: "re_test_key",
    SUPPORT_TO_EMAIL: "support@zigs.app",
  };
  const req2 = new Request("https://app.zigs.app/api/support/message", {
    method: "POST",
    headers: { "content-type": "application/json", "x-zigs-support-token": TOK },
    body: JSON.stringify({ threadId: TID, text: "Second message", walletLabel: "Main" }),
  });
  const res2 = await supportRoute(req2, mailEnv, new URL(req2.url), fakeFetch);
  const body2 = await res2.json();
  assert.equal(body2.configured, true);
  assert.equal(body2.delivered, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.reply_to, "reply+" + TID + "@zigs.app");
  assert.equal(sent[0].body.to[0], "support@zigs.app");

  // Inbound webhook rejects missing/wrong secret
  const badHook = new Request("https://app.zigs.app/api/support/inbound", {
    method: "POST",
    headers: { "content-type": "application/json", "x-support-webhook-secret": "wrong" },
    body: JSON.stringify({ to: "reply+" + TID + "@zigs.app", text: "Hi there" }),
  });
  assert.equal(isAuthorizedSupportWebhook(badHook, mailEnv), false);
  assert.equal((await supportRoute(badHook, mailEnv, new URL(badHook.url))).status, 401);

  // Valid inbound webhook appends support reply and user reads it back
  const goodHook = new Request("https://app.zigs.app/api/support/inbound", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-support-webhook-secret": "hook-secret-123",
    },
    body: JSON.stringify({
      to: "reply+" + TID + "@zigs.app",
      text: "Here is how to restore.\n\n> Second message",
    }),
  });
  assert.equal(isAuthorizedSupportWebhook(goodHook, mailEnv), true);
  const hookRes = await supportRoute(goodHook, mailEnv, new URL(goodHook.url));
  assert.equal(hookRes.status, 200);

  const readReq = new Request("https://app.zigs.app/api/support/thread?thread=" + TID, {
    headers: { "x-zigs-support-token": TOK },
  });
  const readBody = await (await supportRoute(readReq, mailEnv, new URL(readReq.url))).json();
  assert.equal(readBody.messages.length, 3);
  assert.equal(readBody.messages[2].from, "support");
  assert.equal(readBody.messages[2].text, "Here is how to restore.");
  console.log("ok  outbound Resend bridge, token isolation, and inbound email reply");
}
console.log("support: ok");
