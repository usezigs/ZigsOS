import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import {
  beginLedgerTestPairing,
  readLedgerAppInfo,
  readLedgerTestAttempt,
  readLedgerTestWallet,
  readLedgerTestWalletProof,
  verifyLedgerTestWalletProof,
} from "../hardware/ledger-app.js";
import { makeTestRoster } from "../dev/hardware/test-roster.js";
import { encodeChain } from "../sol/plain/chain.js";
import { plainPins, sendSolIntent, sendTokenIntent } from "../sol/plain/intent.js";
import { base58 } from "../sol/docs.js";
import { deriveProgramAddress } from "../sol/pda.js";
import { exchange } from "./ledger-speculos-fixture.mjs";

const DEVNET_GENESIS = Uint8Array.fromHex(
  "ce59db5080fc2c6d3bcf7ca90712d3c2e5e6c28f27f0dfbb9953bdb0894c03ab",
);
const SYSTEM_PROGRAM = new Uint8Array(32);
const TOKEN_PROGRAM = Uint8Array.fromHex(
  "06ddf6e1d765a193d9cbe146ceeb79ac1cb485ed5f5b37913a8cf5857eff00a9",
);
const ATA_PROGRAM = Uint8Array.fromHex(
  "8c97258f4e2489f1bb3d1029148e0d830b5a1399daff1084048e7bd8dbe9f859",
);
const USDC_DEVNET_MINT = Uint8Array.fromHex(
  "3b442cb3912157f13a933d0134282d032b5ffecd01a2dbf1b7790608df002ea7",
);
const RENT_ZERO = 650_240n;
const RENT_NONCE = 1_056_640n;
const RENT_TOKEN = 1_488_440n;
const NONCE_VALUE = Uint8Array.from({ length: 32 }, (_, i) => (i + 17) & 0xff);
const PAYER_KEY = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
const PAYER = new Uint8Array(await crypto.subtle.exportKey("raw", PAYER_KEY.publicKey));
const RECIPIENT = Uint8Array.from({ length: 32 }, (_, i) => (i + 41) & 0xff);

async function verifyDevnetRpcSimulation(message, groupSigHex) {
  const rpcUrl = process.env.HELIUS_DEVNET_URL || process.env.SOLANA_DEVNET_RPC_URL;
  if (!rpcUrl) return;
  const rpc = async (method, params = []) => {
    const r = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    assert.equal(r.ok, true, `Devnet RPC HTTP ${r.status}`);
    const body = await r.json();
    if (body.error) throw new Error(`Devnet RPC ${body.error.code}: ${body.error.message}`);
    return body.result;
  };
  const genesis = await rpc("getGenesisHash");
  assert.equal(genesis, base58(DEVNET_GENESIS.toHex()), "Live Devnet genesis must match pin");
  const payerSig = new Uint8Array(await crypto.subtle.sign("Ed25519", PAYER_KEY.privateKey, message));
  const groupSig = Uint8Array.fromHex(groupSigHex);
  const wire = new Uint8Array(message.length + 128);
  wire.set(message, 0);
  wire.set(payerSig, message.length);
  wire.set(groupSig, message.length + 64);
  const sim = await rpc("simulateTransaction", [
    Buffer.from(wire).toString("base64"),
    { encoding: "base64", sigVerify: true },
  ]);
  assert.notEqual(sim?.value?.err, "SignatureFailure", "Devnet rejected 2-of-3 FROST signature");
  console.log("Live Solana Devnet RPC simulateTransaction(sigVerify:true) passed:",
    JSON.stringify(sim?.value?.err));
}

let observedScreen;
let deviceExchanges = 0;
const transport = {
  close() {},
  async exchange(request, timeout) {
    deviceExchanges++;
    try {
      return await exchange(request, timeout, request[1] === 0x42 ? observedScreen : undefined);
    } catch (cause) {
      throw new Error("Speculos transport failed at command " + request[1].toString(16), { cause });
    }
  },
};

let zcashWasm;
let solWasm;
async function initEngines() {
  zcashWasm = await import(new URL("../pkg/zigs_engine.js", import.meta.url));
  await zcashWasm.default({
    module_or_path: await readFile(new URL("../pkg/zigs_engine_bg.wasm", import.meta.url)),
  });
  solWasm = await import(new URL("../sol/wasm/sol_wasm.js", import.meta.url));
  await solWasm.default({
    module_or_path: await readFile(new URL("../sol/wasm/sol_wasm_bg.wasm", import.meta.url)),
  });
}

function nonceAccountData(authority, value) {
  const data = new Uint8Array(80);
  const view = new DataView(data.buffer);
  view.setUint32(0, 1, true);
  view.setUint32(4, 1, true);
  data.set(authority, 8);
  data.set(value, 40);
  view.setBigUint64(72, 5_000n, true);
  return data;
}

function tokenAccountData(mint, owner, amount) {
  const data = new Uint8Array(165);
  data.set(mint, 0);
  data.set(owner, 32);
  new DataView(data.buffer).setBigUint64(64, amount, true);
  data[108] = 1;
  return data;
}

function parseReadRows(intent, pins) {
  return solWasm.plain_reads(intent, pins).split("\n").map(row => {
    const [role, hex] = row.split("\t");
    return { role, hex, key: Uint8Array.fromHex(hex) };
  });
}

async function buildPublicSolSpec(groupHex, amountLamports) {
  const group = Uint8Array.fromHex(groupHex);
  const pins = plainPins({ cluster: "devnet", mode: "plain" }, groupHex, PAYER.toHex());
  const intent = sendSolIntent(0, NONCE_VALUE.toHex(), RECIPIENT.toHex(), amountLamports);
  const message = solWasm.plain_compile_message(intent, pins);
  const rows = parseReadRows(intent, pins);
  const nonceRow = rows.find(r => r.role === "nonce");
  const reads = rows.map(row => {
    if (row.role === "payer") {
      return { ...row, account: { lamports: 5_000_000_000n, owner: SYSTEM_PROGRAM,
        executable: false, data: new Uint8Array(0) } };
    }
    if (row.role === "group") {
      return { ...row, account: { lamports: 10_000_000_000n, owner: SYSTEM_PROGRAM,
        executable: false, data: new Uint8Array(0) } };
    }
    if (row.role === "nonce") {
      return { ...row, account: { lamports: RENT_NONCE, owner: SYSTEM_PROGRAM,
        executable: false, data: nonceAccountData(group, NONCE_VALUE) } };
    }
    if (row.role === "recipient") {
      return { ...row, account: { lamports: 2_000_000n, owner: SYSTEM_PROGRAM,
        executable: false, data: new Uint8Array(0) } };
    }
    return { ...row, account: null };
  });
  const chain = encodeChain({
    genesis: DEVNET_GENESIS,
    rents: [RENT_ZERO, RENT_NONCE, RENT_TOKEN],
    reads,
  });
  const plainDigest = solWasm.sol_plain_digest(pins, message);
  return {
    message, intent, pins, chain, plainDigest,
    upload: {
      payer: PAYER,
      recipient: RECIPIENT,
      nonceAccount: nonceRow.key,
      nonceValue: NONCE_VALUE,
      nonceAuthority: group,
      lamportsPerSignature: 5_000n,
      sourceBalance: 10_000_000_000n,
      message,
    },
  };
}

async function buildPublicUsdcSpec(groupHex, amountUnits) {
  const group = Uint8Array.fromHex(groupHex);
  const pins = plainPins({ cluster: "devnet", mode: "plain" }, groupHex, PAYER.toHex());
  const intent = sendTokenIntent(0, NONCE_VALUE.toHex(), 0, RECIPIENT.toHex(), amountUnits);
  const message = solWasm.plain_compile_message(intent, pins);
  const rows = parseReadRows(intent, pins);
  const nonceRow = rows.find(r => r.role === "nonce");
  const sourceRow = rows.find(r => r.role === "source");
  const destRow = rows.find(r => r.role === "dest");
  const [, bump] = await deriveProgramAddress({
    programAddress: base58(ATA_PROGRAM.toHex()),
    seeds: [RECIPIENT, TOKEN_PROGRAM, USDC_DEVNET_MINT],
  });
  const reads = rows.map(row => {
    if (row.role === "payer") {
      return { ...row, account: { lamports: 5_000_000_000n, owner: SYSTEM_PROGRAM,
        executable: false, data: new Uint8Array(0) } };
    }
    if (row.role === "group") {
      return { ...row, account: { lamports: 10_000_000_000n, owner: SYSTEM_PROGRAM,
        executable: false, data: new Uint8Array(0) } };
    }
    if (row.role === "nonce") {
      return { ...row, account: { lamports: RENT_NONCE, owner: SYSTEM_PROGRAM,
        executable: false, data: nonceAccountData(group, NONCE_VALUE) } };
    }
    if (row.role === "recipient") {
      return { ...row, account: { lamports: 2_000_000n, owner: SYSTEM_PROGRAM,
        executable: false, data: new Uint8Array(0) } };
    }
    if (row.role === "source") {
      return { ...row, account: { lamports: RENT_TOKEN, owner: TOKEN_PROGRAM,
        executable: false, data: tokenAccountData(USDC_DEVNET_MINT, group, 10_000_000n) } };
    }
    return { ...row, account: null };
  });
  const chain = encodeChain({
    genesis: DEVNET_GENESIS,
    rents: [RENT_ZERO, RENT_NONCE, RENT_TOKEN],
    reads,
  });
  const plainDigest = solWasm.sol_plain_digest(pins, message);
  return {
    message, intent, pins, chain, plainDigest,
    upload: {
      payer: PAYER,
      recipient: RECIPIENT,
      nonceAccount: nonceRow.key,
      nonceValue: NONCE_VALUE,
      nonceAuthority: group,
      lamportsPerSignature: 5_000n,
      sourceBalance: 10_000_000n,
      token: {
        source: sourceRow.key,
        destination: destRow.key,
        destinationBump: bump,
        destinationExists: false,
        rentExemptMinimum: RENT_TOKEN,
      },
      message,
    },
  };
}

function signPrivateSolShare(stage, digestHex, commitMap, nonces) {
  return new Promise((resolve, reject) => {
    const child = spawn("cargo", [
      "run", "--quiet", "--locked", "--no-default-features",
      "--features", "payment-signing",
      "--example", "private_sol_fixture", "--", "--share",
    ], { cwd: new URL("../../firmware/ledger", import.meta.url) });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", code => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(stderr || "Failed to sign Private SOL share (" + code + ")"));
    });
    child.stdin.end([
      digestHex,
      JSON.stringify(stage.keyPackage),
      JSON.stringify(nonces),
      JSON.stringify(commitMap),
    ].join("\n") + "\n");
  });
}

function buildPrivateSolSpec(groupHex, viewingSeedHex) {
  return new Promise((resolve, reject) => {
    const child = spawn("cargo", [
      "run", "--quiet", "--locked", "--no-default-features",
      "--features", "payment-signing",
      "--example", "private_sol_fixture",
    ], { cwd: new URL("../../firmware/ledger", import.meta.url) });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", code => {
      if (code === 0) resolve({ ...JSON.parse(stdout.trim()), signShare: signPrivateSolShare });
      else reject(new Error(stderr || "Failed to build Private SOL fixture (" + code + ")"));
    });
    child.stdin.end(`${groupHex} ${viewingSeedHex}\n`);
  });
}

function buildZcashPczt(fvk) {
  return new Promise((resolve, reject) => {
    const child = spawn("cargo", [
      "run", "--quiet", "--locked", "--no-default-features",
      "--features", "zcash-transaction-fixture",
      "--example", "zcash_transaction_fixture",
    ], { cwd: new URL("../../firmware/ledger", import.meta.url) });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", code => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(stderr || "Failed to build Zcash PCZT (" + code + ")"));
    });
    child.stdin.end(`${fvk}\n`);
  });
}

function assertShown(observed, expected) {
  const text = [...observed].join(" ");
  for (const needle of expected) {
    assert.ok(observed.has(needle) || text.includes(needle),
      "Missing trusted display detail: " + needle + " (saw: " + text + ")");
  }
}

await initEngines();
const info = await readLedgerAppInfo(transport);
assert.equal(info.protocolMinor, 11, "Expected payment-signing protocol 1.11");
assert.equal(info.capabilities, 7, "Expected all 3 live payment capabilities (0x07)");
console.log("App info verified:", info);

// 1. Pair, enroll roster, run Zcash + Solana ceremonies, save & verify wallet proof.
const pairing = await beginLedgerTestPairing(transport, "42".repeat(10), 3);
const paired = await pairing.confirm();
const roster = await makeTestRoster(transport, paired);
const enrollment = await roster.confirm();
await roster.exchange(enrollment, (chain, status) => console.log(chain, status), info.protocolMinor);
await roster.save(enrollment);
const walletHash = roster.snapshot().walletHash;
assert.equal(await readLedgerTestWallet(transport), walletHash);
const challenge = crypto.getRandomValues(new Uint8Array(32)).toHex();
const proof = await readLedgerTestWalletProof(transport, enrollment, walletHash, challenge);
assert.equal(await verifyLedgerTestWalletProof(
  enrollment.roster.seats[2].identity, proof, walletHash, challenge,
), true);
console.log("Three-device enrollment and saved wallet proof verified.");

// 2. Public Solana SOL transfer across ALL THREE pairs.
let lastSolMessage;
const solBuilder = async (groupHex) => {
  const spec = await buildPublicSolSpec(groupHex, 1_500_000_000n);
  lastSolMessage = spec.message;
  return spec;
};
const beforeOffline = deviceExchanges;
const solOffline = await roster.signLivePublicSolana(enrollment, [1, 2], solBuilder);
assert.equal(deviceExchanges, beforeOffline, "Software pair [1, 2] must not touch the Ledger");
assert.equal(solOffline.signature.length, 128);
console.log("Public SOL pair [1, 2] signed offline:", solOffline.signature.slice(0, 16) + "...");

for (const seat of [1, 2]) {
  observedScreen = new Set();
  const res = await roster.signLivePublicSolana(enrollment, [seat, 3], solBuilder);
  assert.equal(res.signature.length, 128);
  assertShown(observedScreen, [
    "Review Solana payment",
    "Solana Devnet",
    "Ledger 3 + software " + seat,
    "Sign public SOL",
    "1.500000000 SOL",
    "0.000010000 SOL",
  ]);
  console.log(`Public SOL pair [${seat}, 3] signed on Flex:`, res.signature.slice(0, 16) + "...");
  if (seat === 1) await verifyDevnetRpcSimulation(lastSolMessage, res.signature);
}

// 3. Public Solana allowlisted SPL (USDC) transfer with account creation rent.
const usdcBuilder = (groupHex) => buildPublicUsdcSpec(groupHex, 2_500_000n);
observedScreen = new Set();
const usdcRes = await roster.signLivePublicSolana(enrollment, [1, 3], usdcBuilder);
assert.equal(usdcRes.signature.length, 128);
assertShown(observedScreen, [
  "Review Solana payment",
  "Solana Devnet",
  "Ledger 3 + software 1",
  "2.500000 USDC",
  "0.000010000 SOL",
  "If account needed, up to",
  "0.001488440 SOL",
  "Fee payer total, up to",
  "0.001498440 SOL",
  "Sign public USDC",
]);
console.log("Public USDC pair [1, 3] signed on Flex:", usdcRes.signature.slice(0, 16) + "...");

// 4. Fault checks: burn-before-share on bad peer commitment & stale generation rejection.
const genBeforeBurn = (await readLedgerTestAttempt(transport, "solana")).generation;
observedScreen = new Set();
await assert.rejects(
  roster.signLivePublicSolana(enrollment, [1, 3], async (g) => ({
    ...(await buildPublicSolSpec(g, 1_500_000_000n)), corruptPeerCommitment: true,
  })),
  { code: "pairing-restart" },
);
const afterBurn = await readLedgerTestAttempt(transport, "solana");
assert.equal(afterBurn.generation, genBeforeBurn + 1n);
assert.equal(afterBurn.status, "consumed", "Failed finish must still burn the journal ticket");
console.log("Burn-before-share verified: generation", afterBurn.generation, "burned on bad peer commitment.");

// 5. Live Shielded Zcash Testnet payment signing on Flex.
observedScreen = new Set();
const zcashRes = await roster.signLiveZcash(enrollment, [1, 3], 4_500_000, buildZcashPczt);
assert.equal(zcashRes.actions, 1);
assertShown(observedScreen, [
  "Review Zcash payment",
  "Zcash Testnet",
  "Ledger 3 + software 1",
  "0.00100000 ZEC",
  "0.00010000 ZEC",
  "Returned to this wallet",
  "0.00890000 ZEC",
  "Sign shielded ZEC",
  "None",
]);
console.log("Live Shielded Zcash pair [1, 3] signed on Flex.");

// 6. Live Private SOL payment signing across ALL THREE pairs.
const beforePrivateOffline = deviceExchanges;
const privOffline = await roster.signLivePrivateSolana(enrollment, [1, 2], buildPrivateSolSpec);
assert.equal(deviceExchanges, beforePrivateOffline, "Private SOL [1, 2] must not touch Ledger");
assert.equal(privOffline.signature.length, 128);
console.log("Private SOL pair [1, 2] signed offline:", privOffline.signature.slice(0, 16) + "...");

for (const seat of [1, 2]) {
  observedScreen = new Set();
  const res = await roster.signLivePrivateSolana(enrollment, [seat, 3], buildPrivateSolSpec);
  assert.equal(res.signature.length, 128);
  assertShown(observedScreen, [
    "Review private SOL",
    "Solana Devnet",
    "Ledger 3 + software " + seat,
    "Recipient, part 1 of 3",
    "Recipient, part 2 of 3",
    "Recipient, part 3 of 3",
    "Recipient gets",
    "Sign private SOL",
    "Returned to this wallet",
    "0.002000000 SOL",
    "0.003000000 SOL",
  ]);
  console.log(`Private SOL pair [${seat}, 3] signed on Flex:`, res.signature.slice(0, 16) + "...");
}

// 7. Fault checks: stale generation replay & malformed body upload refusal.
const latestSolGen = (await readLedgerTestAttempt(transport, "solana")).generation;
await assert.rejects(
  roster.signLivePrivateSolana(enrollment, [1, 3], async (g, s) => ({
    ...(await buildPrivateSolSpec(g, s)), generation: latestSolGen,
  })),
);
await assert.rejects(
  roster.signLivePrivateSolana(enrollment, [1, 3], async (g, s) => ({
    ...(await buildPrivateSolSpec(g, s)), malformedBody: Uint8Array.of(1, 2, 3, 4),
  })),
);
console.log("Stale generation replay and malformed upload refusals verified.");
console.log("ALL COMBINED PAYMENT-SIGNING SPECULOS CHECKS PASSED.");
