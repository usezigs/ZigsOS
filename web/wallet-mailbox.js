// An optional store-and-forward transport for authenticated paired-wallet packets.
// The mailbox receives opaque packets and never decides who may approve a payment.
export const MAILBOX_PACKET_LIMIT = 24_000_000;
export const mailboxTag = value => typeof value === "string" && /^"[a-f0-9]{64}"$/.test(value);
const skipped = Symbol();
const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
const packetTag = async bytes => '"' + hex(await crypto.subtle.digest("SHA-256", bytes)) + '"';

export function mailboxOrigin(text) {
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
      url.pathname !== "/" || url.search || url.hash ||
      !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$/.test(url.hostname)) return null;
    return url.origin;
  } catch { return null; }
}

export function mailboxOrigins(values) {
  return Array.isArray(values) && values.length <= 2 &&
    Array.from(values).every(value => typeof value === "string" && mailboxOrigin(value) === value) &&
    new Set(values).size === values.length;
}

async function capability(key, gid, role, origin) {
  const utf8 = new TextEncoder();
  const mac = await crypto.subtle.importKey("raw", utf8.encode(key),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const input = utf8.encode(`zigs/wallet-mailbox/v1/\n${origin}\n${gid}\n${role}`);
  return hex(await crypto.subtle.sign("HMAC", mac, input));
}

export function walletMailbox({ gid, role, origins, call, prepare, accept }) {
  if (!mailboxOrigins(origins) || !origins.length) throw new Error("Invalid approval mailboxes.");
  const routes = origins.map((origin, index) => {
    let received, published, inFlight;
    async function deliver(auth, signal) {
      const routeAuth = { ...auth, active: () => !signal.aborted && auth.active() };
      const active = () => {
        signal.throwIfAborted();
        if (!auth.active()) throw new Error("Unlock the wallet to deliver approval updates.");
      };
      active();
      const peer = await capability(auth.key, gid, 3 - role, origin);
      const own = await capability(auth.key, gid, role, origin);
      const request = (slot, method, tag, body = new Uint8Array()) =>
        call({ kind: "mailbox", mailbox: index, slot, method, tag, body }, signal);
      async function receive() {
        active();
        const incoming = await request(peer, "GET", received);
        active();
        if (incoming.status === 200) {
          const tag = incoming.headers.etag;
          if (!mailboxTag(tag) || !incoming.body.length || tag !== await packetTag(incoming.body))
            throw new Error("Invalid mailbox response.");
          active();
          await accept(gid, new TextDecoder("utf-8", { fatal: true }).decode(incoming.body), routeAuth);
          received = tag;
        } else if (incoming.status === 404) {
          received = undefined;
        } else if (incoming.status !== 304 || !received || incoming.headers.etag !== received || incoming.body.length) {
          throw new Error("Approval delivery is unavailable.");
        }
      }

      async function send() {
        // Read the destination revision before taking the latest local snapshot. Conditional
        // replacement keeps a delayed upload from overwriting a newer packet.
        active();
        const current = await request(own, "HEAD");
        active();
        const tag = current.status === 404 ? "*" : current.headers.etag;
        if (tag !== "*" ? current.status !== 200 || !mailboxTag(tag) : current.status !== 404)
          throw new Error("Approval delivery is unavailable.");
        const update = await prepare(gid, routeAuth, published?.etag === tag ? published.stamp : undefined);
        if (!update) return;
        const body = new TextEncoder().encode(update.packet);
        if (body.length > MAILBOX_PACKET_LIMIT) throw new Error("The approval update is too large.");
        const expectedTag = await packetTag(body);
        active();
        const saved = await request(own, "PUT", tag, body);
        if (saved.status === 412) return;
        if (saved.status !== 204 || saved.headers.etag !== expectedTag)
          throw new Error("Approval delivery is unavailable.");
        published = { stamp: update.stamp, etag: saved.headers.etag };
      }

      // A missing peer response must not prevent this device from publishing its own update.
      try { await receive(); }
      finally { await send(); }
    }
    return (auth, signal) => {
      if (inFlight?.signal === signal) return inFlight.promise;
      const promise = navigator.locks.request("zigs-wallet-mailbox:" + gid + ":" + origin,
        { ifAvailable: true }, lock => lock ? deliver(auth, signal) : Promise.reject(skipped)).finally(() => {
        if (inFlight?.promise === promise) inFlight = null;
      });
      inFlight = { signal, promise };
      return promise;
    };
  });
  return async (auth, signal) => {
    const polls = routes.map(deliver => deliver(auth, signal));
    try {
      // The healthy mailbox can keep polling while the other connection is still timing out.
      await Promise.any(polls);
      return true;
    } catch (error) {
      for (const failure of error.errors) if (failure !== skipped) throw failure;
      return false;
    }
  };
}
