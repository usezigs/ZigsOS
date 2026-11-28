// Keep the browser wallet and signatures real. The opt-in drill uses Tor only for mailbox traffic.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { mailboxOrigins } from "../../web/wallet-mailbox.js";
import { validGateway } from "../../web/tor-transport.js";
import { approvalMailboxStore, startTestApprovalMailbox, testMailboxAccessHeader,
  validMailboxAccess } from "./test-approval-mailbox.mjs";
import { WalletTestChain, waitForWallet } from "./tor-payment-fixture.mjs";
import { torBodylessResponses } from "../../web/build-tor-response.mjs";
const web = createRequire(new URL("../../web/package.json",import.meta.url));
const fork = process.argv.includes("--sol-fork");
const deliveryCutover = process.argv.includes("--delivery-cutover");
const outagePayment = process.argv.includes("--outage-payment");
const failover = process.argv.includes("--mailbox-failover") || deliveryCutover || outagePayment;
const mailboxMode = process.argv.includes("--mailbox") || failover;
const mailboxOrigin = "https://approval-mailbox.example.invalid";
const backupOrigin = "https://backup-mailbox.example.invalid";
const frame = "/openglass-dist/file-setup-network.html";
const packetTag = packet => '"' + createHash("sha256").update(packet).digest("hex") + '"';

export function liveMailboxOptions(env) {
  const gateway = env.ZIGS_TOR_TEST_GATEWAY;
  const origins = [env.ZIGS_TEST_MAILBOX_PRIMARY, env.ZIGS_TEST_MAILBOX_BACKUP];
  const access = [env.ZIGS_TEST_MAILBOX_PRIMARY_ACCESS, env.ZIGS_TEST_MAILBOX_BACKUP_ACCESS];
  if (!validGateway(gateway) || !mailboxOrigins(origins))
    throw new Error("Provide a verified test gateway pin and two distinct test mailbox HTTPS " +
      "origins.");
  if (access.some(value => value !== undefined && !validMailboxAccess(value)))
    throw new Error("The optional test mailbox access tokens must each contain 64 lowercase " +
      "hex characters.");
  if (access[0] && access[0] === access[1])
    throw new Error("Use a different test access token for each mailbox.");
  return { gateway, origins, access };
}

function mailboxObservations() {
  const packets = new Map(), reads = new Map();
  function recordWrite(status, etag, bytes) {
    if (status !== 204) return;
    const packet = new TextDecoder().decode(Uint8Array.from(bytes));
    if (packet.length && packetTag(packet) === etag) packets.set(etag, packet);
  }
  function recordRead(frame, status, etag) {
    const read = reads.get(frame) || { outage: false, otherReply: false, etags: new Set() };
    if (status === 503) read.outage = true;
    else read.otherReply = true;
    if (status === 200) read.etags.add(etag);
    reads.set(frame, read);
  }
  return {
    observe(frame, method, status, etag, bytes) {
      if (method === "PUT") recordWrite(status, etag, bytes);
      if (method === "GET") recordRead(frame, status, etag);
    },
    packets: () => [...packets.values()],
    polled: frame => reads.has(frame),
    receivedBy: frame => [...(reads.get(frame)?.etags ||
      [])].map(tag => packets.get(tag)).filter(Boolean),
    unavailable: frame => reads.get(frame)?.outage && !reads.get(frame).otherReply,
  };
}

function mailboxFixture(operator = approvalMailboxStore()) {
  return { ...mailboxObservations(), ...operator };
}
function carrier() {
  const waiters = new Map();
  return async (url,body) => {
    assert.match(new URL(url).pathname,/^\/[a-f0-9]{64}$/);
    if (!waiters.has(url)) {
      return new Promise(resolve => waiters.set(url,{body,resolve}));
    }
    const first = waiters.get(url);
    waiters.delete(url);
    assert.notEqual(Boolean(body),Boolean(first.body));
    first.resolve(new Response(body ? Uint8Array.from(body) : ""));
    return new Response(first.body ? Uint8Array.from(first.body) : "");
  };
}
function solRead(body) {
  const raw = typeof body === "string" ? body : Buffer.from(body || []).toString();
  const request = JSON.parse(raw);
  const mainnet = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
  const result = request.method === "getGenesisHash" ? mainnet
    : request.method === "getBalance" ? {context:{slot:200},value:12345} : 200;
  return Response.json({id:request.id,jsonrpc:"2.0",result});
}
function testChainResponse(chain, source, url, body) {
  if (url.endsWith("/GetLightdInfo")) {
    return new Response(Uint8Array.of(0,0,0,0,6,34,4,109,97,105,110),
      {headers:{"content-type":"application/grpc-web+proto","grpc-status":"0"}});
  }
  return chain.response(url,Uint8Array.from(body),"main",source);
}

async function fixtureEndpoint({ source, url, body, options, chain, exchange, mailboxes }) {
  assert.ok(source.url() === "about:srcdoc");
  let res;
  if (url === "https://check.torproject.org/api/ip") res = Response.json({IsTor:true});
  else if (mailboxes.has(new URL(url).origin)) {
    const mailbox = mailboxes.get(new URL(url).origin);
    res = await mailbox.respond(new URL(url).pathname,body,options.method,options.headers);
    mailbox.observe(source,options.method,res.status,res.headers.get("etag"),body);
  }
  else if (new URL(url).origin === "https://ppng.io") res = await exchange(url,body);
  else if (new URL(url).origin === "https://mainnet.helius-rpc.com") {
    res = fork ? await (await import("./solana-fork.mjs")).route(url,body,source) : solRead(body);
  } else if (fork && new URL(url).hostname === "d3gbdb0egjwcw9.cloudfront.net") {
    res = await (await import("./solana-fork.mjs")).keyChunk(url,options.headers.range);
    return {base64:Buffer.from(await res.arrayBuffer()).toString("base64"),status:res.status};
  } else {
    res = testChainResponse(chain, source, url, body);
  }
  return {bytes:[...new Uint8Array(await res.arrayBuffer())],status:res.status,
    headers:Object.fromEntries(res.headers)};
}

async function bindChain(page,chain,exchange,mailboxes) {
  await page.exposeBinding("privateEndpoint", ({frame:source},url,body,options) =>
    fixtureEndpoint({source,url,body,options,chain,exchange,mailboxes}));
}

async function bindLiveMailboxes(page, { origins, access }, mailboxes) {
  await page.exposeBinding("liveMailboxRoute", ({ frame: source }, url) => {
    assert.equal(source.url(), "about:srcdoc");
    const target = new URL(url);
    const route = target.pathname === "/v1/packet" && !target.search && !target.hash
      ? origins.indexOf(target.origin) : -1;
    return route < 0 ? null : { route, access: access[route] };
  });
  await page.exposeBinding("liveMailboxObserve", ({ frame: source }, ...observation) => {
    const [route, method, status, etag, bytes] = observation;
    assert.equal(source.url(), "about:srcdoc");
    mailboxes.get(origins[route]).observe(source, method, status, etag, bytes);
  });
}

async function configureMailboxes(dialog, routes, savedMailbox) {
  const address = dialog.getByLabel("Approval mailbox address (optional)", { exact: true });
  if (!await address.isVisible()) {
    await dialog.getByText("Independent approval delivery", { exact: true }).click();
  }
  const backup = dialog.getByLabel("Backup approval mailbox address (optional)", { exact: true });
  if (savedMailbox) {
    assert.equal(await address.inputValue(), routes[0] || "",
      "the primary preference was restored");
    assert.equal(await backup.inputValue(), routes[1] || "", "the backup preference was restored");
  } else {
    await address.fill(routes[0] || "");
    await backup.fill(routes[1] || "");
  }
}

export async function privateFixture(sw, live) {
  const result = await web("esbuild").build({
    entryPoints:["web/private-wallet-frame.js"],bundle:true,write:false,format:"iife",
    platform:"browser",target:"es2022",define:{"import.meta.url":'""'},
    logLevel:live ? "silent" : "warning",
    external:["fs","fs/promises","os","path","stream","net","@kpstreams/quic-client"],
    plugins:[{name:"local",setup(b) {
      b.onResolve({filter:/^tor-js\/wasm-base64$/,namespace:"file"},() => (
        {path:"client",namespace:"fixture"}));
      b.onLoad({filter:/.*/,namespace:"fixture"},() => ({resolveDir:fileURLToPath(new URL(
        "../../web/",import.meta.url)),contents:`
        ${live ? 'import { TorClient as LiveClient, Log, storage } from "tor-js/wasm-base64"; ' +
          'export { Log, storage };'
          : 'export class Log{}; export const storage={MemoryStorage:class{}};'}
        export class TorClient {
          constructor(options) { ${live ? 'this.client = new LiveClient(options);' : ''} }
          close(){ this.client?.close(); }
          async fetch(url,opts) {
          const body = opts.body instanceof Uint8Array ? [...opts.body] : opts.body;
          if (this.client) {
            if (url === "https://check.torproject.org/api/ip") return this.client.fetch(url,opts);
            const target = await window.liveMailboxRoute(url);
            if (target) {
              const headers = Object.fromEntries(new Headers(opts.headers));
              if (target.access) headers["${testMailboxAccessHeader}"] = target.access;
              const reply = await this.client.fetch(url,{...opts,headers});
              await window.liveMailboxObserve(target.route,opts.method,
                reply.redirected ? 400 : reply.status,
                reply.headers.get("etag"),
                opts.method === "PUT" && reply.status === 204 && !reply.redirected ? body : []);
              return reply;
            }
          }
          const headers = Object.fromEntries(new Headers(opts.headers));
          const r = await window.privateEndpoint(url,body,{method:opts.method || "GET",headers});
          if (r.base64) return new Response(Uint8Array.from(atob(r.base64),c=>c.charCodeAt(0)),
            {status:r.status});
          return new Response(r.bytes.length ? new Uint8Array(r.bytes) : null,
            {status:r.status,headers:r.headers});
        }}`}));
    }},torBodylessResponses],
  });
  const mock = result.outputFiles[0].text.replace(/<\/script/gi,"<\\/script");
  const template = await readFile(new URL("../../web" + frame,import.meta.url),"utf8");
  const hash = bytes => createHash("sha256").update(bytes).digest("base64");
  const code = template.replace(/'sha256-[^']+'/,"'sha256-"+hash(mock)+"'")
    .replace(/<script>[\s\S]*<\/script>/,() => "<script>"+mock+"</script>");
  const entry = "/openglass-dist/file-setup.html";
  const shell = await readFile(new URL("../../web" + entry,import.meta.url),"utf8");
  const page = shell.replace(/'sha256-[^']+'/,"'sha256-"+hash(mock)+"'");
  const manifest = sw.replace(/("openglass-dist\/file-setup.html",")[^"]+("\])/,
    "$1"+hash(page)+"$2").replace(/("openglass-dist\/file-setup-network.html",")[^"]+("\])/,
    "$1"+hash(code)+"$2");
  assert.ok(manifest !== sw);
  const chain = new WalletTestChain();
  chain.tip = 3428147;
  const pin = live?.gateway || "192.0.2.1:443:uEi" + "A".repeat(44);
  const origins = live?.origins || (failover ? [mailboxOrigin,backupOrigin] : [mailboxOrigin]);
  const connect = async (p, { savedMailbox = false, routes = origins } = {}) => {
    await p.bringToFront();
    const dialog = p.locator(".connection-picker[open]").filter({ has: p.locator(
      "#private-session-title") });
    const connectButton = dialog.getByRole("button",{name:"Connect through Tor",exact:true});
    const gateway = dialog.getByLabel("Verified Tor gateway pin",{exact:true});
    await gateway.fill("incomplete");
    await connectButton.press("Enter");
    assert.equal(await gateway.getAttribute("aria-invalid"), "true");
    assert.ok(await gateway.evaluate(field => document.activeElement === field));
    await gateway.fill(pin);
    await dialog.getByLabel("Solana provider key (optional)").fill("disposable-test");
    if (mailboxMode || live) {
      await configureMailboxes(dialog, routes, savedMailbox);
    }
    await connectButton.press("Enter");
    await p.waitForFunction(() => window.zigsPrivateSession?.online(), null,
      {timeout:live ? 115_000 : 25_000});
  };
  return {sw:manifest,frame,code,entry,page,run: async devices => {
    const operators = [];
    try {
      if (failover && !live) {
        operators.push(await startTestApprovalMailbox());
        operators.push(await startTestApprovalMailbox());
        console.log("Primary and backup are listening on separate loopback HTTP endpoints.");
      }
      await run(devices,chain,connect,live,operators);
    } finally {
      await Promise.all(operators.map(operator => operator.close()));
    }
  }};
}
async function verifyBackupDelivery({ a, mailbox, backup, phoneFrame, live, timeout,
  verifyReady }) {
        const desktopFrame = privateFrame(a);
        await waitForOutage(mailbox, desktopFrame);
        await waitForQueuedApproval(a, {packets:() => backup.receivedBy(desktopFrame)}, 2, timeout);
        assert.ok(mailbox.unavailable(phoneFrame) && mailbox.unavailable(desktopFrame),
          "both reopened browsers observed only 503 replies from the primary");
        console.log("Both browsers observed the primary outage and retrieved each other's " +
          "acknowledged approval from the backup.");
        if (live) {
          const savedApprovals = () => a.evaluate(async () => {
            const { state } = await import("/app-state.js");
            const { operationDocs } = await import("/private-wallet-store.js");
            return JSON.stringify((await operationDocs(state.gid)).filter(row => /\/sweep\/[12]$/
              .test(row.path)));
          });
          const before = await savedApprovals();
          assert.equal(JSON.parse(before).length, 2);
          const operator = createInterface({ input:process.stdin, output:process.stdout,
            terminal:false });
          try {
            await operator.question(
              "Both approvals are ready. Restore the primary test endpoint, then press Enter.\n");
          } finally { operator.close(); }
          const stalePackets = { packets: () => mailbox.receivedBy(desktopFrame) };
          const deadline = Date.now() + timeout;
          while (!await findApprovalPacket(a, stalePackets, 2, false) && Date.now() < deadline)
            await new Promise(resolve => setTimeout(resolve, 250));
          assert.ok(await findApprovalPacket(a, stalePackets, 2, false),
            "the desktop received the older phone packet from the restored primary");
          assert.ok(await savedApprovals() === before,
            "stale primary data preserved both approvals");
          await verifyReady();
          console.log("Restored primary delivered its older snapshot without rolling back " +
            "either approval.");
        }
}

async function verifyStalePrimary({ a, mailbox, stale, verifyReady }) {
        const savedApprovals = () => a.evaluate(async () => {
          const { state } = await import("/app-state.js");
          const { operationDocs } = await import("/private-wallet-store.js");
          return JSON.stringify((await operationDocs(state.gid)).filter(row => /\/sweep\/[12]$/
            .test(row.path)));
        });
        const approvals = await savedApprovals();
        assert.equal(JSON.parse(approvals).length, 2);
        const previousChecks = mailbox.checked(stale);
        mailbox.setAvailable(true);
        // The primary still holds the phone's snapshot from before it approved.
        // A revalidation shows the browser accepted that snapshot before we check readiness again.
        const deadline = Date.now() + 22_000;
        while (mailbox.checked(stale) === previousChecks && Date.now() < deadline)
          await new Promise(resolve => setTimeout(resolve, 200));
        assert.ok(mailbox.checked(stale) > previousChecks,
          "the browser revalidated the older phone packet");
        assert.ok(await savedApprovals() === approvals,
          "both persisted approvals remain unchanged");
        await verifyReady();
        console.log("Backup mailbox finished staggered approvals during primary outage; older " +
          "primary state left readiness intact.");
}

async function prepareApprovalCopies({ a, live, mailboxes, backup, mailbox, action }) {
      if (!live) for (const route of mailboxes.values()) route.setAvailable(false);
      await action(a,"Approve as device 1");
      if (!live) {
        await a.locator(".file-exchange [role=status]").getByText(/Approval delivery is paused/)
          .waitFor();
        assert.equal(await a.evaluate(() => window.zigsPrivateSession.online()), true);
        for (const route of mailboxes.values()) route.setAvailable(true);
      }
      const timeout = live ? 180_000 : 25_000;
      const copies = await Promise.all(Array.from(mailboxes.values(),
        route => waitForQueuedApproval(a, route, 1, timeout)));
      let stale;
      if (backup) {
        assert.ok(copies[0] !== copies[1], "each operator receives a separately encrypted update");
        if (!live) {
          stale = await findApprovalPacket(a, mailbox, 2, false);
          assert.ok(stale, "the primary has the phone's earlier packet without its approval");
          mailbox.setAvailable(false);
        }
      }
      return { timeout, stale };
}

async function verifyStalePrimaryWhenNeeded({ backup, live, a, mailbox, stale, verifyReady }) {
  if (backup && !live) await verifyStalePrimary({ a, mailbox, stale, verifyReady });
}

async function runMailboxApprovals({ a, b, mailbox, backup, live, mailboxes, connect,
  origins, chain, getRelaySockets, action }) {
      const goingOffline = async p => {
        await p.context().setOffline(true);
        await p.waitForFunction(() => !window.zigsPrivateSession.online());
      };
      const comingOnline = async (p, reload = false) => {
        await p.context().setOffline(false);
        if (reload) await p.reload();
        await connect(p, { savedMailbox: reload });
      };
      const { timeout, stale } = await prepareApprovalCopies({ a, live, mailboxes, backup,
        mailbox, action });
      await goingOffline(a);
      if (live) {
        const operator = createInterface({ input:process.stdin, output:process.stdout,
          terminal:false });
        try {
          await operator.question(
            "Both operators saved the desktop approval. Set the primary test endpoint to " +
              "return 503, then press Enter when the phone should come online.\n");
        } finally { operator.close(); }
      }
      await comingOnline(b, Boolean(live));
      let phoneFrame;
      if (backup) {
        phoneFrame = privateFrame(b);
        await waitForOutage(mailbox, phoneFrame);
        await waitForQueuedApproval(b, {packets:() => backup.receivedBy(phoneFrame)}, 1, timeout);
        await waitForWallet(b, async () => {
          const { state } = await import("/app-state.js");
          const { operationDocs } = await import("/private-wallet-store.js");
          return (await operationDocs(state.gid)).some(row => row.path.endsWith("/sweep/1"));
        }, undefined, {timeout});
      }
      await action(b,"Approve as device 2");
      await waitForQueuedApproval(b, backup || mailbox, 2, timeout);
      await goingOffline(b);
      await comingOnline(a, true);
      const verifyReady = () => waitForWallet(a, async () => {
        const { keys } = (await import("/app-taddress.js")).groupTaddress();
        const part = (await import("/app-sweep.js")).sweepPart(keys, null, null);
        return [...(part?.querySelectorAll("button") || [])].some(button => button.textContent ===
          "Send the move");
      });
      await verifyReady();
      if (backup) await verifyBackupDelivery({ a, mailbox, backup, phoneFrame, live,
        timeout, verifyReady });
      await verifyStalePrimaryWhenNeeded({ backup, live, a, mailbox, stale, verifyReady });
      if (deliveryCutover) {
        await verifyDeliveryCutover(a, connect, origins, mailboxes, verifyReady);
        assert.equal(getRelaySockets(), 0, "Changing delivery routes must not open a hosted relay");
      }
      assert.equal(chain.sends, 0);
      console.log("Desktop and phone took turns online and completed both approvals without " +
        "submitting.");
      if (outagePayment) {
        mailbox.setAvailable(false);
        await verifyOutagePayment(a, b, chain, connect, { action, comingOnline, goingOffline });
        assert.equal(getRelaySockets(), 0,
          "Approval delivery and submission must not use the hosted relay");
      }
      return;
}

function backupMailbox(live, operators) {
  return live ? mailboxObservations() : failover ? mailboxFixture(operators[1]) : null;
}

function mailboxContext(live, operators) {
    const mailbox = live ? mailboxObservations() : mailboxFixture(operators[0]);
    const backup = backupMailbox(live, operators);
    const useMailbox = mailboxMode || live;
    const origins = live?.origins || [mailboxOrigin, backupOrigin];
    const mailboxes = new Map();
    if (useMailbox) mailboxes.set(origins[0], mailbox);
    if (backup) mailboxes.set(origins[1], backup);
    return { mailbox, backup, useMailbox, origins, mailboxes };
}

async function initializePrivateDevices({ devices, chain, connect, live, operators }) {
    const exchange = carrier();
    const { mailbox, backup, useMailbox, origins, mailboxes } = mailboxContext(live, operators);
    let relaySockets = 0;
    for (const p of devices) {
      if (deliveryCutover || outagePayment || fork) p.on("websocket", () => relaySockets++);
      await p.context().setOffline(false);
      await bindChain(p,chain,exchange,live ? new Map() : mailboxes);
      if (live) await bindLiveMailboxes(p,live,mailboxes);
      await p.getByText("Open wallet through Tor",{exact:true}).click();
      await connect(p);
    }
    console.log("Independent private sessions connected");
    return { mailbox, backup, useMailbox, origins, mailboxes, getRelaySockets: () => relaySockets };
}

async function sendPrivateFile(from,to) {
      const button = from.getByRole("button",{name:"Export wallet update",exact:true});
      await button.scrollIntoViewIfNeeded();
      const [file] = await Promise.all([from.waitForEvent("download",{timeout:25000}),
        button.click({timeout:10000})]);
      await to.locator(".file-exchange input[type=file]").setInputFiles(await file.path());
      const status = to.locator(".file-exchange [role=status]");
      await status.getByText(/Imported wallet|acknowledgment/).waitFor();
 }

async function waitForPrivateBalances(devices) {
    for (const p of devices) await waitForWallet(p, async () => {
      const {curChain,runSync} = await import("/app-chain.js");
      const c = curChain();
      if (c?.bal) return true;
      if (c && !c.syncing) runSync(c);
      return false;
    });
    for (const p of devices) {
      await waitForWallet(p,async () => {
        const {sol} = await import("/app-sol.js");
        const worker = await (await import("/sol/session.js")).ensureWorker(sol.ctl);
        const r = await worker.call("balance",{account:"11111111111111111111111111111111"});
        return String(r.lamports ?? r) === "12345";
      });
    }
    console.log("Private Solana workers verified wallet identities and queried RPC.");
}

async function exerciseCarrier(devices, sendFile) {
    const [a,b] = devices;
      const openCarrier = p => p.getByText("Use a public carrier over Tor",{exact:true}).click();
      await Promise.all(devices.map(openCarrier));
      await Promise.all([a.getByRole("button",{name:"Send over Tor",exact:true}).click(),
        b.getByRole("button",{name:"Receive over Tor",exact:true}).click()]);
      await a.locator(".file-exchange [role=status]").getByText(/Sent/).waitFor();
      await b.locator(".file-exchange [role=status]").getByText(/Imported wallet|acknowledgment/)
        .waitFor();
      await sendFile(b,a);
}

async function prepareMailboxPeer({ backup, live, mailbox, b }) {
      if (backup && !live) {
        const deadline = Date.now() + 20_000;
        while (mailbox.packets().length !== 2 && Date.now() < deadline)
          await new Promise(resolve => setTimeout(resolve, 200));
        assert.equal(mailbox.packets().length, 2, "the primary holds snapshots from both devices");
      }
      await b.context().setOffline(true);
      await b.waitForFunction(() => !window.zigsPrivateSession.online());
}

async function run(devices,chain,connect,live,operators) {
    const [a,b] = devices;
    const { mailbox, backup, useMailbox, origins, mailboxes, getRelaySockets } =
      await initializePrivateDevices({ devices, chain, connect, live, operators });
    const sendFile = sendPrivateFile;
    for (const p of devices) await waitForWallet(p,async () => {
      const {sol} = await import("/app-sol.js");
      if (!sol?.ctl?.rpcUrl) return false;
      const {agreement} = await import("/sol/ceremony.js");
      const result = agreement(sol.ctl);
      if (result.state === "differ") throw new Error(result.why);
      return result.state === "agree";
    });
    if (fork) {
      await (await import("./solana-fork.mjs")).exercise(devices,sendFile,connect);
      assert.equal(getRelaySockets(), 0, "The Solana drill may not open a hosted relay WebSocket");
      return;
    }
    await waitForPrivateBalances(devices);
    if (!useMailbox) await exerciseCarrier(devices, sendFile);
    for (const p of devices) await waitForWallet(p,async () =>
      !!(await import("/app-taddress.js")).groupTaddress().keys);
    if (useMailbox) await prepareMailboxPeer({ backup, live, mailbox, b });
    await a.evaluate(async () => {
      const {keys} = (await import("/app-taddress.js")).groupTaddress();
      await (await import("/app-sweep.js")).proposeSweep(keys,async () => ({
        utxos:[{txid:"ab".repeat(32),index:0,height:3428143,value:1000000}]}));
    });
    const action = (p,name) => waitForWallet(p,async text => {
      const {keys} = (await import("/app-taddress.js")).groupTaddress();
      const part = (await import("/app-sweep.js")).sweepPart(keys,null,null);
      const btn = [...(part?.querySelectorAll("button") || [])].find(n => n.textContent === text);
      if (btn) btn.click();
      return !!btn;
    },name);
    if (useMailbox) return runMailboxApprovals({ a, b, mailbox, backup, live, mailboxes,
      connect, origins, chain, getRelaySockets, action });
    await action(a,"Approve as device 1");
    await waitForWallet(a,async () => (await import("/private-wallet-store.js"))
      .operationDocs(location.hash.slice(1)).then(rows=>rows.some(r=>r.path.endsWith("/sweep/1"))));
    await sendFile(a,b); await sendFile(a,b);
    await b.locator(".file-exchange [role=status]").getByText(/acknowledgment/).waitFor();
    await action(b,"Approve as device 2");
    await waitForWallet(b,async () => (await import("/private-wallet-store.js"))
      .operationDocs(location.hash.slice(1)).then(rows=>rows.some(r=>r.path.endsWith("/sweep/2"))));
    await sendFile(b,a); await action(a,"Send the move");
    await a.getByRole("button",{name:"Connect through Tor"}).waitFor({timeout:180000});
    assert.equal(chain.sends,1);
    await connect(a); await action(a,"Send the move");
    await waitForWallet(a,async () => (await import("/private-wallet-store.js"))
      .operationDocs(location.hash.slice(1)).then(rows=>rows.some(r=>
        r.path.endsWith("/sweep/sent"))),
      undefined,{timeout:180000});
    await sendFile(a,b);
    assert.equal(chain.sends,1);
    console.log("Two verified approvals, real shielded proof and lost-reply recovery passed.");
  }

function sameApprovedMove(approved, peerApproval) {
  return peerApproval.txid === approved.txid && peerApproval.digest === approved.digest
    && peerApproval.value === approved.value && peerApproval.fee === approved.fee;
}

function matchingMinedReceipt(receipt, height, peerApproval) {
  return receipt && receipt.confirmed && receipt.height === height && receipt.value ===
    peerApproval.value;
}

async function verifyOutagePayment(sender, peer, chain, connect, { action, comingOnline,
  goingOffline }) {
  const verifiedMove = page => page.evaluate(async () => {
    const [{ Z }, { sdb }, { state }, { netName }, { sec }, { localSeats },
      { groupTaddress }] = await Promise.all([
      import("/app-engine.js"), import("/app-groups.js"), import("/app-state.js"),
      import("/app-chain.js"), import("/app-keystore.js"), import("/app-seats.js"),
        import("/app-taddress.js"),
    ]);
    const proposal = await sdb.doc("groups/" + state.gid + "/sweep/proposal").get();
    const [seat] = localSeats(), { keys } = groupTaddress();
    const group = JSON.stringify({ t:state.g.t, keys,
      key_package:JSON.stringify(sec(state.gid,seat).keyPackage) });
    return JSON.parse(Z.sweepCheck(proposal.data().pczt, group, state.wallet.orchard_fvk,
      netName(state.g)));
  });
  const hasSentRecord = page => page.evaluate(async () => {
    const [{ state }, { operationDocs }] = await Promise.all([
      import("/app-state.js"), import("/private-wallet-store.js"),
    ]);
    return (await operationDocs(state.gid)).some(row => row.path.endsWith("/sweep/sent"));
  });
  const approved = await verifiedMove(sender);
  chain.expectSweepReceipt(approved.txid);
  await action(sender, "Send the move");
  await sender.getByRole("button", { name:"Connect through Tor",
    exact:true }).waitFor({timeout:180_000});
  assert.equal(chain.sends, 1);
  assert.equal(await hasSentRecord(sender), false);
  console.log("The disposable chain accepted the approved Zcash transaction and dropped its " +
    "reply.");

  await connect(sender, { savedMailbox:true });
  await action(sender, "Send the move");
  await sender.getByText(/Submission is still unconfirmed/).waitFor({timeout:180_000});
  assert.ok(chain.withheldReads > 0);
  assert.equal(await hasSentRecord(sender), false);
  assert.equal(chain.sends, 1,
    "A reconnect without chain evidence must not broadcast a second time");
  console.log("The submitting device lost its reply. Lookup stayed unconfirmed, with no sent " +
    "record or second broadcast.");

  await goingOffline(sender);
  await comingOnline(peer, true);
  await waitForWallet(peer, async () => {
    const { keys } = (await import("/app-taddress.js")).groupTaddress();
    if (!keys) return false;
    return (await import("/app-sweep.js")).sweepPart(keys, null, null)?.textContent
      .includes("2 of 2 devices approved");
  });
  const peerApproval = await verifiedMove(peer);
  assert.ok(sameApprovedMove(approved, peerApproval),
    "The second device independently decoded the exact approved move");
  const received = () => peer.evaluate(async txid => {
    const { curChain } = await import("/app-chain.js");
    return curChain()?.received?.find(row => row.txid === txid) ?? null;
  }, peerApproval.txid);
  assert.equal(await received(), null, "A peer approval alone cannot create a receipt");
  assert.equal(await hasSentRecord(peer), false);

  const height = chain.mineSweep();
  await waitForWallet(peer, async txid => {
    const { curChain, runSync } = await import("/app-chain.js");
    const wallet = curChain();
    if (!wallet) return false;
    if (wallet.received?.some(row => row.txid === txid && row.confirmed)) return true;
    if (!wallet.syncing) await runSync(wallet);
    return false;
  }, peerApproval.txid);
  const receipt = await received();
  assert.ok(matchingMinedReceipt(receipt, height, peerApproval),
    "The peer's normal block scan must independently verify the exact amount, transaction and " +
      "height");
  const rawVerified = await peer.evaluate(async txid => {
    const [{ Z }, { curChain }] = await Promise.all([import("/app-engine.js"),
      import("/app-chain.js")]);
    const { cw, url } = curChain();
    const hash = txid.match(/../g).reverse().join("");
    const raw = await Z.fetchTransaction(url, hash);
    cw.attachTransaction(txid, raw);
    return true;
  }, peerApproval.txid);
  assert.ok(rawVerified && chain.receiptReaders.has(privateFrame(peer)));
  assert.equal(await hasSentRecord(peer), false,
    "The second device verified the receipt from the chain alone");
  const menu = peer.locator("#wallet-menu");
  if (await menu.isVisible()) await menu.click();
  await peer.locator('[data-sidebar-nav="activity"]').click();
  const receiptRow = peer.locator('.activity-ledger [data-key$=":' + peerApproval.txid + '"]');
  await receiptRow.getByText("Received ZEC", { exact:true }).waitFor();
  await receiptRow.getByText("Confirmed", { exact:true }).waitFor();
  const block = await peer.evaluate(n => n.toLocaleString(), height);
  assert.ok((await receiptRow.innerText()).includes("block\u00a0" + block));
  assert.equal(chain.sends, 1);
  console.log("Device 2 independently verified the mined transaction, amount and block using " +
    "its own chain connection.");
}

async function verifyDeliveryCutover(page, connect, origins, mailboxes, verifyReady) {
  const records = () => page.evaluate(async () => {
    const { state } = await import("/app-state.js");
    const { operationDocs } = await import("/private-wallet-store.js");
    const { progress } = await import("/file-setup-store.js");
    const sweep = (await operationDocs(state.gid)).filter(row => /\/sweep\/(?:proposal|[12])$/.test(
      row.path));
    return { id:state.gid, threshold:state.g.t, devices:state.g.n, role:progress(state.gid).role,
      sweep };
  });
  const lease = (holder) => page.evaluate(async owner => {
    const { state } = await import("/app-state.js");
    const { sdb } = await import("/app-groups.js");
    const reply = await sdb.doc("groups/" + state.gid + "/solgate/1").acquire({ holder:owner,
      ttlMs:60_000 });
    return reply.acquired;
  }, holder);
  const claim = () => page.evaluate(async () => {
    const { state } = await import("/app-state.js");
    const { gkeys } = await import("/app-keystore.js");
    return globalThis.zigsTorWallet.claimBroadcast(state.gid, gkeys[state.gid], "a1".repeat(32));
  });
  const before = await records();
  assert.ok(before.sweep.length === 3 && before.threshold === 2 && before.devices === 2 &&
    before.role === 1);
  assert.ok(await lease("fixture-original-holder"));
  assert.ok(await claim());
  for (const routes of [[origins[1]], origins]) {
    const previousFrame = privateFrame(page);
    await page.getByRole("button", { name:"Disconnect Tor", exact:true }).click();
    assert.ok(previousFrame.isDetached(), "The previous private transport must be torn down");
    await connect(page, { routes });
    assert.deepEqual(await page.evaluate(() => globalThis.zigsPrivateSession.mailboxes), routes);
    const currentFrame = privateFrame(page);
    const deadline = Date.now() + 14_000;
    while (!routes.every(origin => mailboxes.get(origin).polled(currentFrame)) &&
      Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    for (const [origin, mailbox] of mailboxes) assert.equal(mailbox.polled(currentFrame),
      routes.includes(origin));
    await verifyReady();
    assert.ok(JSON.stringify(await records()) === JSON.stringify(before),
      "A route change must preserve the wallet, signer rule, exact proposal and both approvals");
    assert.equal(await lease("fixture-competing-holder"), false,
      "The original operational lease is still active");
    assert.equal(await claim(), false, "A route change cannot clear a one-time broadcast claim");
  }
  console.log("Backup-only cutover and rollback preserved the pending proposal, both " +
    "approvals, the operational lease and the submission claim.");
}

function privateFrame(page) {
  const frame = page.frames().find(frame => frame.url() === "about:srcdoc");
  assert.ok(frame, "the wallet reopened its Tor frame");
  return frame;
}

async function waitForOutage(mailbox, frame) {
  const deadline = Date.now() + 90_000;
  while (!mailbox.unavailable(frame) && Date.now() < deadline)
    await new Promise(resolve => setTimeout(resolve, 250));
  assert.ok(mailbox.unavailable(frame),
    "the reopened browser did not observe a primary 503 response");
}

async function waitForQueuedApproval(page, mailbox, seat, timeout) {
  const deadline = Date.now() + timeout;
  do {
    const found = await findApprovalPacket(page, mailbox, seat, true);
    if (found) return found;
    await new Promise(resolve => setTimeout(resolve, 200));
  } while (Date.now() < deadline);
  throw new Error("The mailbox did not receive the synthetic approval.");
}

function findApprovalPacket(page, mailbox, seat, hasApproval) {
  return page.evaluate(async ({ packets, seat, hasApproval }) => {
    const { state } = await import("/app-state.js");
    const { gkeys } = await import("/app-keystore.js");
    const { Z } = await import("/app-engine.js");
    const scope = "zigs/wallet-exchange/v1/mainnet/" + state.gid + "/" + seat;
    return packets.find(packet => {
      try {
        const [payload] = JSON.parse(Z.secretOpen(gkeys[state.gid], scope, packet));
        const [, , rows] = JSON.parse(payload);
        return rows.some(([path]) => path.endsWith("/sweep/" + seat)) === hasApproval;
      } catch { return false; }
    });
  }, { packets: mailbox.packets(), seat, hasApproval });
}
