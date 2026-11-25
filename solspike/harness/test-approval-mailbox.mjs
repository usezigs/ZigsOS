import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { MAILBOX_PACKET_LIMIT } from "../../web/wallet-mailbox.js";

const packetPath = "/v1/packet";
const slotLimit = 8;
export const testMailboxAccessHeader = "x-zigs-test-mailbox-access";
export const validMailboxAccess = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

// An ephemeral operator fixture for disposable wallets.
export function approvalMailboxStore() {
  const slots = new Map();
  const checks = new Map();
  let available = true;

  function rejectStatus(path, method, headers) {
    if (path !== packetPath) return 404;
    if (!["GET", "HEAD", "PUT"].includes(method)) return 405;
    if (typeof headers.authorization !== "string" || !/^Bearer [a-f0-9]{64}$/.test(headers.authorization))
      return 401;
    if (!available) return 503;
  }

  function respond(path, body, method, headers) {
    const rejected = rejectStatus(path, method, headers);
    if (rejected) return new Response(null, { status: rejected });
    const slot = headers.authorization;
    const current = slots.get(slot);
    const meta = current && { etag: current.tag };
    if (method === "HEAD" || method === "GET") {
      if (!current) return new Response(null, { status: 404 });
      if (method === "GET" && headers["if-none-match"] === current.tag) {
        checks.set(current.tag, (checks.get(current.tag) || 0) + 1);
        return new Response(null, { status: 304, headers: meta });
      }
      return new Response(method === "GET" ? current.packet : null, { headers: meta });
    }

    if (!body?.length) return new Response(null, { status: 400 });
    if (body.length > MAILBOX_PACKET_LIMIT) return new Response(null, { status: 413 });
    const match = headers["if-match"], absent = headers["if-none-match"];
    if (current ? match !== current.tag || absent !== undefined : absent !== "*" || match !== undefined)
      return new Response(null, { status: 412 });
    if (!current && slots.size >= slotLimit) return new Response(null, { status: 503 });
    const packet = Uint8Array.from(body);
    const tag = packetTag(packet);
    if (current && current.tag !== tag) checks.delete(current.tag);
    slots.set(slot, { packet, tag });
    return new Response(null, { status: 204, headers: { etag: tag } });
  }

  return {
    rejectStatus, respond,
    packets: () => Array.from(slots.values(), value => new TextDecoder().decode(value.packet)),
    checked: packet => checks.get(packetTag(packet)) || 0,
    setAvailable: value => { available = value; },
  };
}

function packetTag(packet) {
  return '"' + createHash("sha256").update(packet).digest("hex") + '"';
}

export async function startTestApprovalMailbox(port = 0, access) {
  if (access !== undefined && !validMailboxAccess(access)) throw new Error("Invalid test mailbox access token.");
  const accessKey = access && Buffer.from(access, "hex");
  const store = approvalMailboxStore();
  const server = createServer(async (request, response) => {
    const { url, method, headers } = request;
    response.setHeader("Cache-Control", "no-store");
    try {
      const presented = headers[testMailboxAccessHeader];
      if (accessKey && (!validMailboxAccess(presented) || !timingSafeEqual(accessKey, Buffer.from(presented, "hex")))) {
        response.writeHead(401, { Connection: "close" }).end();
        return;
      }
      const rejected = store.rejectStatus(url, method, headers);
      if (rejected) {
        response.writeHead(rejected, method === "PUT" ? { Connection: "close" } : {}).end();
        return;
      }
      let body;
      if (url === packetPath && method === "PUT") {
        const chunks = [];
        let bytes = 0;
        for await (const chunk of request) {
          bytes += chunk.length;
          if (bytes > MAILBOX_PACKET_LIMIT) {
            response.writeHead(413, { Connection: "close" }).end();
            return;
          }
          chunks.push(chunk);
        }
        body = Buffer.concat(chunks, bytes);
      }
      const reply = store.respond(url, body, method, headers);
      response.writeHead(reply.status, Object.fromEntries(reply.headers))
        .end(reply.body ? Buffer.from(await reply.arrayBuffer()) : undefined);
    } catch {
      if (!response.headersSent && !response.destroyed) response.writeHead(400).end();
    }
  });
  server.requestTimeout = 30_000;
  server.maxConnections = 8;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  return {
    ...store,
    async respond(path, body, method, headers) {
      if (path !== packetPath) throw new Error("Unexpected test mailbox path.");
      return fetch(origin + packetPath, { method, headers, redirect: "error",
        body: method === "PUT" ? Uint8Array.from(body) : undefined });
    },
    address: server.address().port,
    close: () => new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    }),
  };
}

if (import.meta.main) {
  try {
    const port = Number(process.env.ZIGS_TEST_MAILBOX_PORT ?? "8787");
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error();
    const mailbox = await startTestApprovalMailbox(port, process.env.ZIGS_TEST_MAILBOX_ACCESS);
    let available = true;
    process.on("SIGUSR2", () => {
      available = !available;
      mailbox.setAvailable(available);
      console.log(available ? "Test mailbox accepting requests." : "Test mailbox returning HTTP 503.");
    });
    console.log("Test mailbox listening on loopback port", mailbox.address);
  } catch {
    console.error("Unable to start the test mailbox. Check the configured loopback port.");
    process.exitCode = 1;
  }
}
