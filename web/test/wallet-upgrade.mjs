import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { atomic, exactAmount, paymentImpact } from "../payment-impact.js";
import { fundingShortfall } from "../funding-shortfall.js";
import { siteOrigin, siteRequest, readSiteGrant, grantAllows } from "../connected-sites-model.js";
import { siteRisks } from "../site-risk.js";
import { transactionRisks } from "../transaction-risks.js";
import { base58Bytes } from "../sol/plain/guard.js";
import { installBroker } from "../extension/background.js";
import * as W from "../sol/wasm/sol_wasm.js";
import { prepareWebsiteTransfer, reviewWebsiteTransfer, proposeWebsiteTransfer } from "../sol/plain/website.js";
import { COLLECTIONS, base58 } from "../sol/docs.js";
import { frostId } from "../util.js";

const now = 1_800_000_000_000;
assert.equal(atomic(Number.MAX_SAFE_INTEGER + 1), null);
assert.equal(atomic("1.1"), null);
assert.equal(atomic("-1"), null);
assert.equal(exactAmount("18446744073709551615", 9, "SOL"), "18446744073.709551615 SOL");
const impact = { amount: "100000000", fee: "10000", balance: "200000000", decimals: 8, symbol: "ZEC", observedAt: now, now };
assert.equal(paymentImpact(impact).remaining, 99990000n);
assert.equal(paymentImpact({ ...impact, feeFromWallet: false }).remaining, 100000000n);
assert.equal(paymentImpact({ ...impact, observedAt: now - 60001 }).remaining, null);
assert.equal(paymentImpact({ ...impact, observedAt: now + 1 }).remaining, null);
assert.equal(paymentImpact({ ...impact, balance: "1" }).remaining, null);
assert.equal(paymentImpact({ ...impact, fee: undefined }), null);
const funding = { amount: 20n, balance: 10n, reserved: 3n, observedAt: now, now };
assert.equal(fundingShortfall(funding).missing, 13n);
assert.equal(fundingShortfall({ ...funding, balance: 30n }).missing, 0n);
assert.equal(fundingShortfall({ ...funding, observedAt: now - 60001 }), null);
assert.equal(fundingShortfall({ ...funding, balance: null }), null);

assert.equal(siteOrigin("https://shop.example.com/path"), "https://shop.example.com");
assert.equal(siteOrigin("http://localhost:8787/"), "http://localhost:8787");
for (const origin of ["javascript:alert(1)", "https://user:secret@example.com", "http://example.com", "file:///tmp/wallet.html"])
  assert.throws(() => siteOrigin(origin));
const address = "11111111111111111111111111111111";
const params = { asset: "sol", recipient: address, amount: "0.1", account: address, chain: "solana:mainnet" };
assert.equal(siteRequest("prepareTransfer", params).params.amount, "0.1");
assert.throws(() => siteRequest("prepareTransfer", { ...params, chain: "solana:devnet" }));
assert.throws(() => siteRequest("prepareTransfer", { ...params, amount: 0.1 }));
assert.throws(() => siteRequest("prepareTransfer", { ...params, secret: "forbidden" }));
for (const method of ["signMessage", "signIn", "signTransaction", "signAllTransactions", "__proto__"])
  assert.throws(() => siteRequest(method, {}));
const grant = { origin: "https://shop.example.com", walletId: "synthetic", address, chain: "solana:mainnet", siteOnly: true, at: now };
assert.deepEqual(readSiteGrant(grant, "synthetic"), grant);
assert.throws(() => readSiteGrant(grant, "other-wallet"));
assert.throws(() => readSiteGrant({ ...grant, origin: grant.origin + "/path" }, "synthetic"));
assert.equal(grantAllows(grant, siteRequest("prepareTransfer", params), address), true);
assert.equal(grantAllows(grant, siteRequest("prepareTransfer", params), "other"), false);
assert.equal(siteRisks({ origin: "https://xn--example-ova.example", method: "connect" }).length, 1);

for (const shape of ["s2-send-sol", "s3-send-usdc"]) {
  const message = readFileSync(new URL(`../../wasm-sol/vectors/plain/mainnet-${shape}.msg`, import.meta.url));
  const wire = Buffer.concat([message, Buffer.alloc(message[1] * 64)]).toString("base64");
  assert.deepEqual(transactionRisks(wire), { readable: true, reasons: [] }, "real checked transfer instructions decode");
  assert.equal(transactionRisks(wire.slice(4)).readable, false);
}
function legacyInstruction(program, data) {
  // One signature, one account key, one instruction. A read-only analyzer must still
  // describe dangerous instructions; these bytes are never a signing authorization.
  return Buffer.concat([Buffer.from([1]), Buffer.alloc(64), Buffer.from([1, 0, 0, 1]),
    Buffer.from(base58Bytes(program)), Buffer.alloc(32), Buffer.from([1, 0, 0, data.length]), Buffer.from(data)]).toString("base64");
}
const token = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
assert.match(transactionRisks(legacyInstruction(token, [4])).reasons.join(" "), /permission to spend/);
assert.match(transactionRisks(legacyInstruction(token, [6])).reasons.join(" "), /change control/);
assert.match(transactionRisks(legacyInstruction(token, [9])).reasons.join(" "), /close a token account/);
assert.match(transactionRisks(legacyInstruction(address, [1, 0, 0, 0])).reasons.join(" "), /authority/);
for (const malformed of ["", "%%%", "AAAA", "A".repeat(6000)]) assert.equal(transactionRisks(malformed).readable, false);

function event() {
  const listeners = [];
  return { addListener(fn) { listeners.push(fn); }, async emit(...args) { for (const fn of listeners) await fn(...args); } };
}
const api = { runtime: { onConnect: event(), openOptionsPage() {} }, storage: {
  local: { async get() { return { walletOrigin: "https://wallet.example.com" }; } }, onChanged: event() },
  action: { onClicked: event() }, windows: { async create() {} } };
const broker = installBroker(api);
function port(url, id, frameId = 0) {
  const p = { name: "zigs-connector-v1", sender: { url, tab: { id }, frameId, documentId: "document-" + id },
    onMessage: event(), onDisconnect: event(), messages: [],
    postMessage(message) { this.messages.push(structuredClone(message)); },
    disconnect() { this.closed = true; void this.onDisconnect.emit(); } };
  return p;
}
const wallet = port("https://wallet.example.com/", 1);
const website = port("https://shop.example.com/path", 2);
await api.runtime.onConnect.emit(wallet); await api.runtime.onConnect.emit(website);
await wallet.onMessage.emit({ type: "ready" });
await website.onMessage.emit({ type: "call", id: "silent", method: "connect", params: { silent: true } });
assert.deepEqual(website.messages.at(-1).result.accounts, []);
await website.onMessage.emit({ type: "call", id: "connect", origin: "https://pretend.example.com", method: "connect", params: {} });
const first = wallet.messages.find(message => message.type === "request");
assert.equal(first.origin, "https://shop.example.com", "the origin is taken from the browser sender");
assert.ok(first.expiresAt > Date.now());
await website.onMessage.emit({ type: "call", id: "double", method: "connect", params: {} });
assert.match(website.messages.at(-1).error.message, /already waiting/);
await wallet.onMessage.emit({ type: "response", id: first.id, result: { accounts: [{ address }] } });
await website.onMessage.emit({ type: "call", id: "silent-again", method: "connect", params: { silent: true } });
assert.deepEqual(website.messages.at(-1).result.accounts, [{ address }]);
await wallet.onMessage.emit({ type: "locked" });
await website.onMessage.emit({ type: "call", id: "silent-locked", method: "connect", params: { silent: true } });
assert.deepEqual(website.messages.at(-1).result.accounts, []);
const iframe = port("https://shop.example.com/frame", 3, 1);
await api.runtime.onConnect.emit(iframe); assert.equal(iframe.closed, true);
const readConfig = api.storage.local.get;
let finishConfig;
api.storage.local.get = () => new Promise(resolve => { finishConfig = resolve; });
const closedEarly = port("https://shop.example.com/closed", 4);
const opening = api.runtime.onConnect.emit(closedEarly);
closedEarly.disconnect(); finishConfig({ walletOrigin: "https://wallet.example.com" });
await opening;
assert.deepEqual(closedEarly.messages, [], "a closed page is never registered after a slow configuration read");
api.storage.local.get = readConfig;
await website.onMessage.emit({ type: "call", id: "unknown", method: "signMessage", params: {} });
assert.match(website.messages.at(-1).error.message, /does not support/);
await website.onMessage.emit({ type: "call", id: "expire", method: "connect", params: {} });
const originalNow = Date.now;
Date.now = () => originalNow() + 16 * 60_000;
broker.expire(); Date.now = originalNow;
assert.match(website.messages.at(-1).error.message, /timed out/);
assert.ok(wallet.messages.some(message => message.type === "cancel"));
// Real WASM validation and native chain vectors, with a recording fee signer and relay.
// No group signature, proof, broadcast, or funded transaction is made by this test.
W.initSync({ module: readFileSync(new URL("../sol/wasm/sol_wasm_bg.wasm", import.meta.url)) });
const vector = extension => readFileSync(new URL("../../wasm-sol/vectors/plain/mainnet-s2-send-sol." + extension, import.meta.url));
const pins = vector("pins"), group = pins.subarray(2, 34).toString("hex"), payer = pins.subarray(34).toString("hex");
const expected = vector("answer").toString(), recipient = /^recipient (\S+)$/m.exec(expected)[1];
const chain = vector("chain"); let position = 32;
const rents = [0, 80, 165].map(() => { const value = chain.readBigUInt64LE(position); position += 8; return value; });
const table = new Map();
const count = chain[position++];
for (let index = 0; index < count; index++) {
  position++; const address = base58(chain.subarray(position, position + 32).toString("hex")); position += 32;
  let account = null;
  if (chain[position++]) {
    const lamports = chain.readBigUInt64LE(position).toString(); position += 8;
    const owner = base58(chain.subarray(position, position + 32).toString("hex")); position += 32;
    const executable = chain[position++] === 1, size = chain.readUInt32LE(position); position += 4;
    const data = chain.subarray(position, position + size).toString("base64"); position += size;
    account = { lamports, owner, executable, data };
  }
  table.set(address, account);
}
assert.equal(position, chain.length);
let feeSignatures = 0, relayWrites = 0;
const packageId = frostId(1), packageValue = { verifying_shares: { [packageId]: "synthetic-share" } };
const held = { sol: { keyPackage: { identifier: packageId, verifying_share: "synthetic-share" },
  publicKeyPackage: packageValue, groupKey: group, solSeed: "synthetic-seed", cluster: "mainnet-plain" } };
const controller = {
  W: { ...W, sol_fee_key: () => JSON.stringify({ public: payer, secret: "synthetic-fee-secret" }),
    sol_plain_fee_sign(message, intent, pins, chain) {
      assert.match(W.plain_check_message(message, intent, pins, chain), /^accepted/);
      feeSignatures++; return "55".repeat(64);
    } },
  gid: "synthetic-wallet", base: "groups/synthetic-wallet", opened: 1,
  wallet: { cluster: "mainnet", mode: "plain", label: "mainnet-plain", program: W.sol_wallet_program_label("mainnet", "plain") },
  docs: Object.fromEntries(COLLECTIONS.map(name => [name, {}])),
  loaded: Object.fromEntries([...COLLECTIONS, "solsessions"].map(name => [name, true])),
  wait: 0, sessWait: 0, sessions: [], refresh() {},
  host: { mode: "plain", state: { gid: "synthetic-wallet", g: { n: 3, t: 2 } },
    groupVersion: () => 3, netConfirmed: () => "mainnet", localSeats: () => [1], seatIds: () => [1],
    canWriteAs: () => true, sec: () => held, log() {},
    signedDoc: async () => ({ by: 1, sig: "synthetic-record-signature" }),
    sdb: { doc: () => ({ async set(value) { relayWrites++; assert.equal(value.message, vector("msg").toString("hex")); } }) } },
};
controller.docs.soldone[1] = { groupKey: group, publicKeyPackage: JSON.stringify(packageValue), cluster: "mainnet-plain", program: controller.wallet.program };
controller.docs.solfee[1] = { key: payer, cluster: "mainnet-plain" };
const worker = { async call(method, args) {
  if (method === "genesis") return { genesis: base58(chain.subarray(0, 32).toString("hex")) };
  if (method === "rent") return { lamports: String(rents[[0, 80, 165].indexOf(args.space)]) };
  if (method === "accounts") return { accounts: args.addresses.map(address => structuredClone(table.get(address) ?? null)) };
  throw new Error("Unexpected network operation: " + method);
} };
const ensure = async () => worker, origin = "https://shop.example.com";
const transfer = { asset: "sol", recipient, amount: "1.5" };
const prepared = await prepareWebsiteTransfer(controller, ensure, origin, transfer);
assert.equal(feeSignatures, 0); assert.equal(relayWrites, 0);
const reviewed = await reviewWebsiteTransfer(controller, ensure, origin, prepared.transaction);
assert.ok(reviewed.rows.some(row => row.name === "units" && row.value === "1500000000"));
await assert.rejects(reviewWebsiteTransfer(controller, ensure, "https://other.example.com", prepared.transaction), /Prepare/);
const tampered = Buffer.from(prepared.transaction, "base64"); tampered[10] ^= 1;
await assert.rejects(reviewWebsiteTransfer(controller, ensure, origin, tampered.toString("base64")), /Prepare/);
assert.equal(feeSignatures, 0);
const attempts = await Promise.allSettled([
  proposeWebsiteTransfer(controller, ensure, origin, prepared.transaction, reviewed.rows),
  proposeWebsiteTransfer(controller, ensure, origin, prepared.transaction, reviewed.rows),
]);
assert.equal(attempts.filter(value => value.status === "fulfilled").length, 1, "a double click publishes one proposal");
assert.equal(feeSignatures, 1); assert.equal(relayWrites, 1);
await assert.rejects(reviewWebsiteTransfer(controller, ensure, origin, prepared.transaction), /Prepare/);
await assert.rejects(prepareWebsiteTransfer(controller, ensure, origin, transfer), /already proposed/);
const changedWallet = await prepareWebsiteTransfer(controller, ensure, origin, { ...transfer, amount: "1.4" });
controller.opened++;
await assert.rejects(reviewWebsiteTransfer(controller, ensure, origin, changedWallet.transaction), /Prepare/);
const expiring = await prepareWebsiteTransfer(controller, ensure, origin, transfer);
Date.now = () => originalNow() + 121000;
await assert.rejects(reviewWebsiteTransfer(controller, ensure, origin, expiring.transaction), /Prepare/);
Date.now = originalNow;
assert.equal(feeSignatures, 1); assert.equal(relayWrites, 1);
console.log("Wallet upgrade: exact amounts, funding reservations, permissions, risks, broker isolation, and real-WASM website preparation, tampering, expiry, wallet switching and duplicate proposal checks passed");
