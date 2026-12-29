// Pro Contact Support thread storage and two-way email bridge.
// Stores support threads in isolated `support:<threadId>` Durable Object instances
// (never in wallet `g:<gid>` stores) and bridges messages to/from email via Resend
// or any inbound webhook posting to POST /api/support/inbound.

const THREAD_ID = /^[0-9a-f]{32}$/;
const TOKEN_HEX = /^[0-9a-f]{32,64}$/;
const MAX_TEXT = 4000;
const MAX_MESSAGES = 100;
const MAX_BODY = 65_536;
const NO_STORE = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
const enc = new TextEncoder();

const json = (data, status = 200) => Response.json(data, { status, headers: NO_STORE });

function equalBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function validSecret(provided, expected) {
  if (!provided || !expected) return false;
  return equalBytes(enc.encode(provided), enc.encode(expected));
}

function isHttpsRequest(req, env) {
  if (env?.DEV_NO_AUTH === "1") return true;
  const visitor = req.headers.get("cf-visitor") || "";
  if (visitor.includes('"http"') || req.headers.get("x-forwarded-proto") === "http") return false;
  return new URL(req.url).protocol === "https:";
}

export function isAuthorizedSupportWebhook(req, env) {
  const secret = env?.SUPPORT_WEBHOOK_SECRET;
  if (!secret || req.method !== "POST" || !isHttpsRequest(req, env)) return false;
  const header = req.headers.get("x-support-webhook-secret") || "";
  if (validSecret(header, secret)) return true;
  const auth = req.headers.get("authorization") || "";
  if (auth.startsWith("Bearer ")) return validSecret(auth.slice(7), secret);
  return false;
}

export function extractThreadId(body) {
  if (THREAD_ID.test(body?.threadId || "")) return body.threadId;
  const toList = Array.isArray(body?.to) ? body.to : [body?.to || ""];
  for (const entry of toList) {
    const m = /reply\+([0-9a-f]{32})@/i.exec(String(entry));
    if (m) return m[1].toLowerCase();
  }
  const subj = /\[Zigs Support #([0-9a-f]{32})\]/i.exec(String(body?.subject || ""));
  return subj ? subj[1].toLowerCase() : null;
}

export function cleanReplyText(raw) {
  const lines = String(raw || "").replace(/\r\n/g, "\n").split("\n");
  const kept = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith(">")) continue;
    if (/^On .+ wrote:\s*$/.test(trimmed)) {
      if (kept.some((l) => l.trim().length > 0)) break;
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n").trim().slice(0, MAX_TEXT);
}

function replyAddress(env, threadId) {
  const domain = env.SUPPORT_REPLY_DOMAIN
    || String(env.SUPPORT_TO_EMAIL || "").split("@")[1]
    || "zigs.app";
  return "reply+" + threadId + "@" + domain;
}

export function emailConfigured(env) {
  return Boolean(env?.RESEND_API_KEY && env?.SUPPORT_TO_EMAIL);
}

async function sendOutboundEmail(env, { threadId, text }, fetchImpl = fetch) {
  if (!emailConfigured(env)) return { delivered: false, reason: "unconfigured" };
  const body = {
    from: env.SUPPORT_FROM_EMAIL || "Zigs Support <support@zigs.app>",
    to: [env.SUPPORT_TO_EMAIL],
    reply_to: replyAddress(env, threadId),
    subject: "[Zigs Support #" + threadId + "] New message",
    text: text + "\n\n---\nThread: " + threadId,
  };
  try {
    const res = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: "Bearer " + env.RESEND_API_KEY,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
    return { delivered: res.ok, reason: res.ok ? "sent" : "provider_error" };
  } catch {
    return { delivered: false, reason: "network_error" };
  }
}

async function readBoundedBytes(req) {
  const len = Number(req.headers.get("content-length"));
  if (Number.isFinite(len) && len > MAX_BODY) return null;
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out;
}

async function readJson(req) {
  const raw = await readBoundedBytes(req);
  if (!raw) return { error: json({ error: "Payload too large." }, 413) };
  try {
    return { body: JSON.parse(new TextDecoder().decode(raw)) };
  } catch {
    return { error: json({ error: "Invalid JSON body." }, 400) };
  }
}

function appendMessage(existing, message) {
  existing.messages.push(message);
  if (existing.messages.length > MAX_MESSAGES) {
    existing.messages = existing.messages.slice(-MAX_MESSAGES);
  }
}

export async function handleSupportStorage(storage, op, payload) {
  const existing = (await storage.get("thread")) || { tokenHash: null, messages: [] };
  if (op === "read") {
    if (existing.tokenHash && existing.tokenHash !== payload.tokenHash) {
      return { error: "forbidden", status: 403 };
    }
    return { messages: existing.messages };
  }
  if (op === "user") {
    if (existing.tokenHash && existing.tokenHash !== payload.tokenHash) {
      return { error: "forbidden", status: 403 };
    }
    existing.tokenHash = existing.tokenHash || payload.tokenHash;
    appendMessage(existing, payload.message);
    await storage.put("thread", existing);
    return { messages: existing.messages, message: payload.message };
  }
  if (op === "mark-delivery") {
    const target = existing.messages.find((m) => m.id === payload.id);
    if (target) {
      target.delivered = payload.delivered;
      target.status = payload.status;
      await storage.put("thread", existing);
    }
    return { messages: existing.messages };
  }
  if (op === "reply") {
    if (!existing.tokenHash) return { error: "not_found", status: 404 };
    appendMessage(existing, payload.message);
    await storage.put("thread", existing);
    return { messages: existing.messages, message: payload.message };
  }
  return { error: "invalid_op", status: 400 };
}

async function handleGetThread(req, env, url) {
  const threadId = url.searchParams.get("thread") || "";
  const token = req.headers.get("x-zigs-support-token") || "";
  if (!THREAD_ID.test(threadId) || !TOKEN_HEX.test(token)) {
    return json({ error: "Invalid thread credentials." }, 400);
  }
  const store = env.STORE.get(env.STORE.idFromName("support:" + threadId));
  const out = await store.supportRequest("read", { tokenHash: await sha256Hex(token) });
  if (out.error) return json({ error: out.error }, out.status || 403);
  return json({ threadId, configured: emailConfigured(env), messages: out.messages });
}

async function handleUserMessage(req, env, fetchImpl) {
  const token = req.headers.get("x-zigs-support-token") || "";
  if (!TOKEN_HEX.test(token)) return json({ error: "Missing support token." }, 400);
  const { body, error } = await readJson(req);
  if (error) return error;
  const threadId = String(body?.threadId || "");
  const text = String(body?.text || "").trim();
  if (!THREAD_ID.test(threadId) || !text || text.length > MAX_TEXT) {
    return json({ error: "Invalid message or thread." }, 400);
  }
  const message = {
    id: crypto.randomUUID(), from: "user", text, at: Date.now(),
    delivered: false, status: "pending",
  };
  const store = env.STORE.get(env.STORE.idFromName("support:" + threadId));
  const saved = await store.supportRequest("user", {
    tokenHash: await sha256Hex(token), message,
  });
  if (saved.error) return json({ error: saved.error }, saved.status || 403);
  const mail = await sendOutboundEmail(env, { threadId, text }, fetchImpl);
  const updated = await store.supportRequest("mark-delivery", {
    id: message.id, delivered: mail.delivered, status: mail.reason,
  });
  return json({
    threadId, configured: emailConfigured(env),
    delivered: mail.delivered, messages: updated.messages,
  });
}

async function handleInboundReply(req, env) {
  if (!isAuthorizedSupportWebhook(req, env)) {
    return json({ error: "Unauthorized webhook." }, 401);
  }
  const { body, error } = await readJson(req);
  if (error) return error;
  const threadId = extractThreadId(body);
  const text = cleanReplyText(body?.text || body?.plain || "");
  if (!threadId || !text) return json({ error: "Missing thread or reply text." }, 400);
  const message = { id: crypto.randomUUID(), from: "support", text, at: Date.now() };
  const store = env.STORE.get(env.STORE.idFromName("support:" + threadId));
  const out = await store.supportRequest("reply", { message });
  if (out.error) return json({ error: out.error }, out.status || 404);
  return json({ ok: true, threadId, count: out.messages.length });
}

export async function supportRoute(req, env, url, fetchImpl = fetch) {
  if (!env?.STORE) return json({ error: "Support storage unavailable." }, 503);
  if (url.pathname === "/api/support/thread" && req.method === "GET") {
    return handleGetThread(req, env, url);
  }
  if (url.pathname === "/api/support/message" && req.method === "POST") {
    return handleUserMessage(req, env, fetchImpl);
  }
  if (url.pathname === "/api/support/inbound" && req.method === "POST") {
    return handleInboundReply(req, env);
  }
  return json({ error: "Not found." }, 404);
}
