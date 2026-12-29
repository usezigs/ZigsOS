import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { patchTorResponse } from "../build-tor-response.mjs";
import { chainMethod, walletRpc } from "../tor-wallet-rpc.js";
import { validGateway, verifyExit, verifyMainnetSetup, blockHeight, readZcash, readSolana, readBusiness } from "../tor-transport.js";
import { authorizeSnapshot, snapshotRequest } from "../tor-business-read.js";
import { newBusinessIdentity, signedBusinessRequest } from "../business-auth.js";
import { PlansService, plansRoute } from "../../cf/src/plans.js";
import { PlansLedger } from "../../cf/src/plans-ledger.js";
import { MemoryStorage } from "../../cf/test/plans-fixture.mjs";

const responseGlue = `({
  __wbg_new_with_opt_readable_stream_and_init_0123: function() {
    return handleError(function(arg0, arg1) {
      const ret = new Response(arg0, arg1);
      return ret;
    }, arguments);
  }
}).__wbg_new_with_opt_readable_stream_and_init_0123`;
const sandbox = { Response, handleError: (run, args) => run(...args) };
assert.throws(() => runInNewContext(responseGlue, sandbox)(new ReadableStream(), { status: 204 }), TypeError);
const torResponse = runInNewContext(patchTorResponse(responseGlue), sandbox);
for (const status of [204, 205, 304]) {
  let cancelled = false;
  const reply = torResponse(new ReadableStream({ cancel() { cancelled = true; } }),
    { status, headers: { etag: '"synthetic-receipt"' } });
  assert.equal(reply.status, status);
  assert.equal(reply.headers.get("etag"), '"synthetic-receipt"');
  assert.equal(reply.body, null);
  assert.ok(cancelled);
}
assert.equal(await torResponse(new Response("synthetic packet").body, { status: 200 }).text(), "synthetic packet");
assert.throws(() => patchTorResponse(""), /Unexpected tor-js Response binding/);

const pin = "192.0.2.1:443:uEi" + "A".repeat(44);
assert.ok(validGateway(pin));
for (const bad of [null, "", "https://" + pin, pin + "/path", pin.replace("443", "0"),
  pin.replace("443", "65536"), pin.replace("192.0.2.1", "999.0.0.1"), pin.slice(1, -1)]) assert.ok(!validGateway(bad));
const frame = (flag, data) => [flag, 0, 0, 0, data.length, ...data];
const block = frame(0, [8, 150, 1]), footer = frame(128, new TextEncoder().encode("grpc-status: 0\r\n"));
const good = Uint8Array.from([...block, ...footer]);
assert.equal(blockHeight(good, null), 150);
for (const bytes of [block, good.slice(0, -1), [...good, 0], [...block, ...block, ...footer],
  [...block, ...frame(128, new TextEncoder().encode("grpc-status: 7\r\n"))]]) {
  assert.throws(() => blockHeight(Uint8Array.from(bytes), null));
}
const client = (factory) => ({ fetch: factory });
await assert.rejects(() => verifyExit(client(() => Response.json({ IsTor: false }))));
await assert.rejects(() => readSolana(client(() => Response.json({ result: { value: 1 } }))));
await assert.rejects(() => readSolana(client(() => { throw new Error("unexpected network"); }), undefined, "invalid"), /Invalid public address/);
await assert.rejects(() => readZcash(client(() => new Response(good))));
await assert.rejects(() => readZcash(client(() => new Response(new Uint8Array(4097),
  { headers: { "content-type": "application/grpc-web+proto" } }))));
assert.equal(await readZcash(client(() => new Response(good, { headers: { "content-type": "application/grpc-web+proto" } }))), 150);

const origin = "https://wallet.example.invalid", scope = "ad".repeat(16);
const id = await newBusinessIdentity(), other = await newBusinessIdentity();
const storage = new MemoryStorage(), service = new PlansService(storage, {});
async function serve(req) {
  req.headers.set("x-zigs-plans-scope", scope);
  return service.fetch(req);
}
const create = await signedBusinessRequest(id, origin + "/api/business/" + scope + "/commands",
  { body: { type: "business.create", label: "Example business" } });
const denied = await serve(create);
assert.equal(denied.status, 403);
assert.equal((await denied.json()).error.code, "contact_sales");
// Give the signed read a provisioned membership in this disposable store only.
await new PlansLedger(storage, {}, { scope })
  .run({ type: "business.create", label: "Example business" }, id.signPk);
const transport = client((url, options) => {
  assert.equal(url, origin + "/api/business/" + scope + "/access-count");
  assert.equal(options.method, "GET"); assert.ok(!options.body);
  assert.deepEqual(Object.keys(options.headers).sort(), ["x-zigs-key", "x-zigs-nonce", "x-zigs-signature", "x-zigs-time"]);
  return serve(new Request(url, options)).then(async (response) => {
    if (response.ok) assert.deepEqual(await response.clone().json(), { assignedWalletCount: 0 });
    return response;
  });
});
const auth = await authorizeSnapshot(scope, id, origin);
const countUrl = origin + "/api/business/" + scope + "/access-count";
for (const config of [{}, { WALLET_PLANS: {}, PLANS_TEST_NETWORK: "devnet" }]) {
  assert.equal((await plansRoute(new Request(countUrl), config)).status, 404);
}
assert.equal((await plansRoute(new Request(countUrl, { method: "POST" }),
  { DEVNET_WALLET_PLANS: {}, PLANS_TEST_NETWORK: "devnet" })).status, 405);
// The scoped signature cannot be presented to the endpoint returning the whole snapshot.
assert.equal((await serve(new Request(origin + "/api/business/" + scope, { headers: auth.headers }))).status, 401);
assert.equal(await readBusiness(transport, undefined, origin, auth), 0);
await assert.rejects(() => readBusiness(transport, undefined, origin, auth), "replay rejected");
await assert.rejects(async () => readBusiness(transport, undefined, origin,
  await authorizeSnapshot(scope, other, origin)), "unassigned reader rejected");
assert.throws(() => snapshotRequest("http://wallet.example.invalid", auth));
assert.throws(() => snapshotRequest(origin, { ...auth, scope: "../commands" }));
console.log("Tor transport: pinned gateway, bounded reads, chain replies and signed Business access pass");

const servicePath = "/cash.z.wallet.sdk.rpc.CompactTxStreamer/";
const lightwallet = "https://zcash-testnet.chainsafe.dev";
const methodOf = (url, method = "POST") => chainMethod(new Request(url, { method }), origin);
assert.equal(methodOf(lightwallet + servicePath + "GetLatestBlock"), "GetLatestBlock");
for (const url of ["https://zcash-mainnet.chainsafe.dev" + servicePath + "SendTransaction",
  lightwallet + servicePath + "GetLatestBlock?redirect=1", origin + "/api/plans/me",
  lightwallet + servicePath + "Unknown"]) assert.equal(methodOf(url), null);
assert.equal(methodOf(lightwallet + servicePath + "SendTransaction", "GET"), null);

let forwarded = false;
const forbidden = { fetch: () => { forwarded = true; throw Error("Unexpected network request"); } };
const group = "d".repeat(20);
for (const msg of [
  { kind: "chain", method: "GetLatestBlock", body: new Uint8Array(2100001) },
  { kind: "group", gid: group, command: { op: "set", path: "groups/" + "a".repeat(20) } },
  { kind: "group", gid: group, command: { op: "claim-broadcast", token: "/" } },
]) await assert.rejects(() => walletRpc(forbidden, origin, msg));
assert.equal(forwarded, false);
const redirect = { fetch: () => new Response(null, { status: 307,
  headers: { location: "https://other.example.invalid" } }) };
await assert.rejects(() => walletRpc(redirect, origin, { kind: "group", gid: group, command: null }));

const chainTip = { kind: "chain", method: "GetLatestBlock", body: new Uint8Array(5) };
for (const msg of [
  { ...chainTip, method: "SendTransaction" }, { ...chainTip, body: Uint8Array.of(0,0,0,0,1) },
  { kind: "group", gid: group, command: { op: "claim-broadcast", token: "a".repeat(64) } },
  { kind: "group", gid: group, command: { op: "set", path: "groups/" + group + "/sessions/1" } },
]) await assert.rejects(() => walletRpc(forbidden, origin, msg, undefined, "", "mainnet"));
assert.equal(forwarded, false);

const genesis = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const testTicket = "123." + "a".repeat(43);
const mainInfo = name => frame(0, [34, name.length, ...new TextEncoder().encode(name)]);
function setupServices(network, info, hash) {
  return client((url, options) => {
    if (url === origin + "/api/tor-wallet/ready") {
      assert.equal(options.headers["x-zigs-relay-ticket"], testTicket);
      return Response.json({ setup: true, network });
    }
    assert.equal(options.headers["x-zigs-relay-ticket"], undefined);
    if (url.endsWith("/GetLightdInfo")) return new Response(Uint8Array.from(info), {
      headers: { "content-type": "application/grpc-web+proto" },
    });
    assert.equal(url, "https://api.mainnet-beta.solana.com");
    return Response.json({ jsonrpc: "2.0", id: 1, result: hash });
  });
}
const serviceCheck = (network, info, hash) =>
  verifyMainnetSetup(setupServices(network, info, hash), undefined, origin, testTicket);
const mainInfoOk = [...mainInfo("main"), ...footer];
await serviceCheck("mainnet", mainInfoOk, genesis);
await assert.rejects(serviceCheck("testnet", mainInfoOk, genesis));
await assert.rejects(serviceCheck("mainnet", [...mainInfo("test"), ...footer], genesis));
await assert.rejects(serviceCheck("mainnet", mainInfo("main"), genesis));
await assert.rejects(serviceCheck("mainnet", mainInfoOk, "devnet"));
console.log("Mainnet setup rejects wrong networks, invalid RPC responses and payment commands");
const fixed = setupServices("mainnet", mainInfoOk, genesis);
const endpoints = [];
const unavailable = client((url, options) => {
  if (url === "https://api.mainnet-beta.solana.com") {
    endpoints.push("primary"); return new Response(null, { status: 429 });
  }
  if (url === "https://solana-rpc.publicnode.com") {
    endpoints.push("secondary");
    assert.equal(options.redirect, "error");
    assert.deepEqual(JSON.parse(options.body), { jsonrpc: "2.0", id: 1, method: "getGenesisHash" });
    assert.equal(options.headers["x-zigs-relay-ticket"], undefined);
    return Response.json({ jsonrpc: "2.0", id: 1, result: genesis });
  }
  return fixed.fetch(url, options);
});
await verifyMainnetSetup(unavailable, undefined, origin, testTicket);
assert.deepEqual(endpoints, ["primary", "secondary"]);
