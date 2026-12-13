import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { MessageChannel, Worker } from "node:worker_threads";
import {
  advanceLedgerTestCounter, beginLedgerTestPairing, beginLedgerTestRoster, ledgerTestPairingEvidence,
  readLedgerAppInfo,
  readLedgerTestAttempt, readLedgerTestWallet, readLedgerTestWalletProof, runLedgerFixedVectors,
  runLedgerZcashReviewFixture, saveLedgerTestWallet, verifyLedgerTestWalletProof,
} from "../hardware/ledger-app.js";
import { makeTestRoster } from "../dev/hardware/test-roster.js";
import { coordinateTestChain } from "../hardware/ceremony-coordinator.js";
import { createRelayCeremonyPeer } from "../hardware/ceremony-relay.js";
import { connectHardwareSetupChannel } from "../hardware/setup-channel.js";
import { openHardwareSetupInvite } from "../hardware/setup-invite.js";
import { createHardwareSetup, testWalletSummary } from "../hardware/setup.js";
import { hardwareTestCommitmentPair } from "../hardware/signing-records.js";

import { exchange } from "./ledger-speculos-fixture.mjs";

let lastFinish;
let observedFixture;
let deviceExchanges = 0;
const transport = {
  close() {},
  async exchange(request, timeout) {
    deviceExchanges++;
    if (request[1] === 0x32) lastFinish = request.slice();
    try {
      return await exchange(request, timeout, request[1] === 0x42 ? observedFixture : undefined);
    } catch (cause) {
      throw new Error("Speculos transport failed at command " + request[1].toString(16), { cause });
    }
  },
};

async function initializeEngines() {
  for (const [glue, binary] of [
    ["pkg/zigs_engine.js", "pkg/zigs_engine_bg.wasm"],
    ["sol/wasm/sol_wasm.js", "sol/wasm/sol_wasm_bg.wasm"],
  ]) {
    const wasm = await import(new URL("../" + glue, import.meta.url));
    await wasm.default({ module_or_path: await readFile(new URL("../" + binary, import.meta.url)) });
  }
}

async function verifyInterruptedAttempt(roster, enrollment, walletHash) {
  const interrupt = {
    ...transport,
    async exchange(request, timeout) {
      const result = await transport.exchange(request, timeout);
      if (request[1] === 0x31) {
        const state = await readLedgerTestAttempt(transport, "zcash");
        assert.deepEqual(state, { walletHash, generation: 1n, status: "abandoned" });
      }
      return result;
    },
  };
  await assert.rejects(roster.sign(interrupt, enrollment, walletHash, () => {}),
    { code: "pairing-restart" });
  assert.equal((await readLedgerTestAttempt(transport, "solana")).status, "fresh");
}

async function testPublicSolanaReview() {
  assert.equal((await readLedgerAppInfo(transport)).capabilities, 0);
  assert.equal((await exchange(Uint8Array.of(0xe7, 0x0a, 0, 0, 0))).toHex(), "6700");
  assert.equal((await exchange(Uint8Array.of(0xe7, 0x0a, 0, 0, 1, 3))).toHex(), "6a80");
  const recipient = "J2xccRtuG43drESLYznHhLhQkLTdfepcKYbiQ9BsJVaf";
  const payer = "3JF3sEqM796hk5WFqA6EtmEwJQ9quALszsfJyvXNQKy3";
  const rent = "0.001488440 SOL";
  for (const [asset, amount] of [[1, "1.500000000 SOL"], [2, "2.500000 USDC"]]) {
    const observed = new Set();
    const request = Uint8Array.of(0xe7, 0x0a, 0, 0, 1, asset);
    assert.equal((await exchange(request, 30_000, observed)).toHex(), "019000");
    for (const text of ["Solana Devnet", amount, "0.000010000 SOL"]) {
      assert.ok(observed.has(text), "Missing trusted display value: " + text);
    }
    const lines = [...observed].join("");
    assert.ok(lines.includes(recipient), "The complete recipient must be displayed");
    assert.ok(lines.includes(payer), "The complete fee payer must be displayed");
    assert.equal(observed.has(rent), asset === 2);
  }
  console.log("The Flex displayed the reviewed SOL and USDC fixtures with exact fees.");
}

async function testPrivateReview(protocolMinor = 5) {
  const app = await readLedgerAppInfo(transport);
  assert.equal(app.protocolMinor, protocolMinor);
  assert.equal(app.capabilities, 0);
  assert.equal((await exchange(Uint8Array.of(0xe7, 0x08, 0, 0, 1, 0))).toHex(), "6700");
  const observed = new Set();
  const request = Uint8Array.of(0xe7, 0x08, 0, 0, 0);
  assert.equal((await exchange(request, 30_000, observed)).toHex(), "019000");
  for (const text of ["Solana Devnet", "0.002000000 SOL", "0.003000000 SOL"]) {
    assert.ok(observed.has(text), "Missing trusted display value: " + text);
  }
  const fixture = await readFile(new URL("../../firmware/ledger/vectors/private-sol-change.bin",
    import.meta.url));
  const recipient = fixture.subarray(95, 194).toString("hex");
  const displayed = [...observed].filter(line => /^[0-9a-f]+$/.test(line)).join("");
  assert.equal(displayed, recipient,
    "The complete recipient must be displayed in order. Saw " + [...observed].join(" | "));
  console.log("The Flex verified and displayed the private SOL fixture and exact change.");
}

async function rejectBadZcashTransfer(projection) {
  const altered = projection.slice();
  altered[altered.length - 1] ^= 1;
  await assert.rejects(runLedgerZcashReviewFixture(transport, altered),
    { code: "pairing-restart" });
  let changed = false;
  const corrupted = {
    ...transport,
    exchange(request, timeout) {
      if (!changed && request[1] === 0x41) {
        changed = true;
        request[request.length - 1] ^= 1;
      }
      return transport.exchange(request, timeout);
    },
  };
  await assert.rejects(runLedgerZcashReviewFixture(corrupted, projection),
    { code: "pairing-restart" });
  assert.equal(changed, true);
  const shifted = {
    ...transport,
    exchange(request, timeout) {
      if (request[1] === 0x41) request[5 + 17] ^= 1;
      return transport.exchange(request, timeout);
    },
  };
  await assert.rejects(runLedgerZcashReviewFixture(shifted, projection),
    { code: "pairing-restart" });
}

async function cancelIncompleteZcashTransfer(projection) {
  let replay;
  let cancelled = false;
  const interrupted = {
    ...transport,
    async exchange(request, timeout) {
      const result = await transport.exchange(request, timeout);
      if (request[1] === 0x41) {
        replay = request.slice();
        return Uint8Array.of(0, 0, 0x90, 0);
      }
      if (request[1] === 0x43) cancelled = result.toHex() === "9000";
      return result;
    },
  };
  await assert.rejects(runLedgerZcashReviewFixture(interrupted, projection),
    { code: "invalid-response" });
  assert.equal(cancelled, true);
  assert.equal((await exchange(replay)).toHex(), "6982");
}

async function zcashReviewProjection() {
  const wasm = await import("../pkg/zigs_engine.js");
  const engine = await readFile(new URL("../pkg/zigs_engine_bg.wasm", import.meta.url));
  await wasm.default({ module_or_path: engine });
  const vectors = JSON.parse(await readFile(
    new URL("../../wasm/src/testdata/sighash-vectors.json", import.meta.url), "utf8",
  ));
  const test = vectors.find(vector => vector.name === "ironwood v6, test network after NU7");
  const main = vectors.find(vector => vector.name === "ironwood v6, mainnet before NU7");
  const project = wasm.hardwareZcashReviewProjection;
  const bytes = project(test.pczt);
  assert.throws(() => project(main.pczt), /cannot be reviewed/);
  assert.throws(() => project(test.pczt.slice(0, -4)), /cannot be reviewed/);
  assert.throws(() => project("!"), /Invalid payment encoding/);
  assert.throws(() => project("A".repeat(90_000)), /exceeds the hardware review limit/);
  const known = await readFile(new URL("../../firmware/ledger/vectors/zcash-ironwood-review.bin",
    import.meta.url));
  assert.deepEqual(bytes, new Uint8Array(known.subarray(132)));
  return bytes;
}

async function testZcashReview(standalone = true) {
  const app = await readLedgerAppInfo(transport);
  assert.equal(app.capabilities, 0);
  if (standalone) {
    assert.equal((await exchange(Uint8Array.of(0xe7, 0x09, 0, 0, 1, 0))).toHex(), "6700");
    assert.equal((await exchange(Uint8Array.of(0xe7, 0x09, 0, 0, 0))).toHex(), "019000");
  }
  const projection = await zcashReviewProjection();
  await rejectBadZcashTransfer(projection);
  await cancelIncompleteZcashTransfer(projection);
  const observed = new Set();
  let replay;
  const observe = {
    ...transport,
    exchange(request, timeout) {
      if (!replay && request[1] === 0x41) replay = request.slice();
      return exchange(request, timeout, observed);
    },
  };
  assert.equal(await runLedgerZcashReviewFixture(observe, projection), true);
  assert.equal((await exchange(replay)).toHex(), "6982");
  for (const text of [
    "Zcash Testnet", "0.00100000 ZEC", "0.00010000 ZEC", "0.00890000 ZEC", "None",
  ]) {
    assert.ok(observed.has(text), "Expected trusted review value " + text);
  }
  const lines = [...observed];
  const recipientIndex = lines.indexOf("To");
  const expected = "utest1lq83smpqk3t7g334694y9xfl6aghhdn2v82vhv96aray3gsdwadv"
    + "kkwqlry6kpyz4tuvp3cg6d6xvwrlcr79qeu9m76ghe6qluj9eys4";
  assert.ok(recipientIndex >= 0);
  assert.ok(lines.slice(recipientIndex + 1).join("").startsWith(expected));
  console.log("The Flex reviewed the transferred Zcash fixture and refused altered transfers.");
}

async function saveVerifiedWallet(roster, enrollment, loseSaveReply) {
  assert.equal(roster.snapshot().phase, "SOL_DKG_VERIFIED");
  assert.equal(roster.snapshot().walletHash, undefined);
  if (!loseSaveReply) return roster.save(enrollment);
  await assert.rejects(roster.save(enrollment), /Simulated lost save response/);
  assert.equal(roster.snapshot().phase, "RECOVERY_REQUIRED");
  assert.equal(roster.snapshot().walletHash, undefined);
  return roster.reconcile(transport);
}

async function prepareSavedWallet(loseSaveReply, standalone, minor = 9) {
  const app = await readLedgerAppInfo(transport);
  assert.equal(app.protocolMinor, minor);
  assert.equal(app.capabilities, 0);
  if (standalone) {
    assert.ok(Object.values(await runLedgerFixedVectors(transport)).every(Boolean));
    assert.equal(await advanceLedgerTestCounter(transport), 1n);
  }
  assert.equal(await readLedgerTestWallet(transport), null);
  assert.equal((await exchange(new Uint8Array([0xe7, 0x33, 0, 0, 32,
    ...new Uint8Array(32).fill(1)]))).toHex(), "6982");
  const setupTransport = {
    ...transport,
    async exchange(request, timeout) {
      const result = await transport.exchange(request, timeout);
      if (loseSaveReply && request[1] === 0x2e) throw new Error("Simulated lost save response");
      return result;
    },
  };
  const pairing = await beginLedgerTestPairing(setupTransport, "42".repeat(10), 3);
  const roster = await makeTestRoster(setupTransport, await pairing.confirm());
  const enrollment = await roster.confirm();
  await initializeEngines();
  const progress = (chain, status) => console.log(chain, status);
  await roster.exchange(enrollment, progress, app.protocolMinor);
  const walletHash = await saveVerifiedWallet(roster, enrollment, loseSaveReply);
  assert.equal(roster.snapshot().phase, "BOTH_VERIFIED");
  if (loseSaveReply) console.log("The saved test wallet was verified after the save reply was lost.");
  assert.equal(await readLedgerTestWallet(transport), walletHash);
  return { roster, enrollment, walletHash, setupTransport };
}

async function testSavedSigning(loseSaveReply) {
  const { roster, enrollment, walletHash } = await prepareSavedWallet(loseSaveReply, true);
  const progress = (chain, status) => console.log(chain, status);
  await verifyInterruptedAttempt(roster, enrollment, walletHash);
  await roster.sign(transport, enrollment, walletHash, progress);
  for (const [chain, generation] of [["zcash", 3n], ["solana", 2n]]) {
    const state = await readLedgerTestAttempt(transport, chain);
    assert.deepEqual(state, { walletHash, generation, status: "consumed" });
  }
  assert.equal((await exchange(lastFinish)).toHex(), "6982");
  assert.equal(await readLedgerTestWallet(transport), walletHash);
  const beforeRecovery = deviceExchanges;
  assert.deepEqual(await roster.rehearseRecovery(enrollment), { zcash: true, solana: true });
  assert.equal(deviceExchanges, beforeRecovery);
  console.log("Both software seats restored and verified their test signatures offline.");
  console.log("Native Flex test passed for both chain receipts, all pairs and stale nonce refusal.");
}

const softwareOperations = [
  "invite", "accept", "readPhone", "propose", "readRoster", "confirm", "collectConsents", "authorize",
  "prepare", "serveCeremony", "close", "persist", "commit", "sign", "verify",
  "beginDkg", "advanceDkg", "finishDkg", "beginViewing", "revealViewing", "finishViewing", "finalize",
];

function relayPortFor(records) {
  const { port1, port2 } = new MessageChannel();
  port1.on("message", ({ op, path, record }) => {
    assert.match(path, /^groups\/[a-f0-9]{20}\/hardware-setup\/[a-f0-9]{64}$/);
    if (op === "set") {
      assert.deepEqual(Object.keys(record), ["sealed"]);
      assert.equal(typeof record.sealed, "string");
      assert.ok(record.sealed.length > 100);
      records.set(path, record);
    }
    port1.postMessage(records.get(path) ?? null);
  });
  return { port: port2, close: () => port1.close() };
}

function separateSoftwareSeat(records, seat) {
  const relay = relayPortFor(records);
  const local = new Worker(new URL("./hardware-seat-worker.mjs", import.meta.url), {
    workerData: { seat, relayPort: relay.port },
    transferList: [relay.port],
  });
  let sequence = 0;
  let pending;
  local.on("message", ({ id, result, failed }) => {
    if (pending?.id !== id) return;
    if (failed) pending.reject(new Error("Software seat " + seat + " rejected its operation"));
    else pending.resolve(result);
    pending = undefined;
  });
  local.on("error", failure => pending?.reject(failure));
  local.on("exit", () => pending?.reject(new Error("Software seat " + seat + " stopped")));
  const call = (method, ...args) => new Promise((resolve, reject) => {
    if (pending) throw new Error("Overlapping requests to the same software seat");
    const id = ++sequence;
    pending = { id, resolve, reject };
    local.postMessage({ id, method, args });
  });
  const stop = () => { relay.close(); return local.terminate(); };
  return { stop, ...Object.fromEntries(softwareOperations.map(method =>
    [method, (...args) => call(method, ...args)])) };
}

async function confirmSeparateRoster(participants) {
  const walletId = "42".repeat(10);
  const [desktop, phone] = participants;
  const invite = await desktop.invite(walletId);
  const tampered = invite.slice(0, -1) + (invite.endsWith("0") ? "1" : "0");
  await assert.rejects(phone.accept(tampered), /rejected its operation/);
  assert.equal(await desktop.readPhone(), null);
  await phone.accept(invite);
  const challenge = await desktop.readPhone();
  const pairing = await beginLedgerTestPairing(transport, walletId, 3, { challenge });
  const paired = await pairing.confirm();
  assert.equal(await phone.readRoster(), null);
  const desktopRoster = await desktop.propose(paired, ledgerTestPairingEvidence(paired));
  assert.deepEqual(await phone.readRoster(), desktopRoster);
  const draft = await beginLedgerTestRoster(transport, desktopRoster.roster, paired);
  assert.equal(draft.code, desktopRoster.code);
  await assert.rejects(phone.confirm("wrong code"), /rejected its operation/);
  const [hardwareSignature] = await Promise.all([
    draft.review(), desktop.confirm(draft.code), phone.confirm(draft.code),
  ]);
  assert.equal(await phone.authorize(), null);
  const signatures = await desktop.collectConsents(hardwareSignature);
  const enrollment = await draft.verify(signatures);
  await assert.rejects(desktop.authorize("00".repeat(32)), /rejected its operation/);
  assert.equal(await desktop.authorize(enrollment.rosterHash), enrollment.rosterHash);
  assert.equal(await phone.authorize(), enrollment.rosterHash);
  return { enrollment, invite };
}

async function setupRelayChannel(fragment, records) {
  const invite = await openHardwareSetupInvite(fragment);
  const engine = await import("../pkg/zigs_engine.js");
  await engine.default({ module_or_path: await readFile(
    new URL("../pkg/zigs_engine_bg.wasm", import.meta.url),
  ) });
  const db = { doc: path => ({
    async get() {
      const row = records.get(path);
      return { exists: !!row, data: () => structuredClone(row) };
    },
    async set(row) {
      assert.deepEqual(Object.keys(row), ["sealed"]);
      records.set(path, structuredClone(row));
    },
  }) };
  return connectHardwareSetupChannel({ invite, seat: 1, db, engine });
}

async function verifySavedDeviceProof(enrollment, walletHash, connection = transport) {
  const challenge = crypto.getRandomValues(new Uint8Array(32)).toHex();
  const proof = await readLedgerTestWalletProof(connection, enrollment, walletHash, challenge);
  const identity = enrollment.roster.seats[2].identity;
  assert.ok(await verifyLedgerTestWalletProof(identity, proof, walletHash, challenge));
  assert.equal(await verifyLedgerTestWalletProof(identity, proof, walletHash,
    crypto.getRandomValues(new Uint8Array(32)).toHex()), false);
  assert.equal(await verifyLedgerTestWalletProof(identity, proof, "01".repeat(32), challenge),
    false);
  assert.equal(await verifyLedgerTestWalletProof(enrollment.roster.seats[1].identity,
    proof, walletHash, challenge), false);
  const zero = new Uint8Array([0xe7, 0x33, 0, 0, 32, ...new Uint8Array(32)]);
  assert.equal((await exchange(zero)).toHex(), "6982");
  assert.equal((await exchange(Uint8Array.of(0xe7, 0x33, 0, 0, 1, 1))).toHex(), "6700");
}

async function finishSeparateSetup(participants, enrollment, channel) {
  const setup = createHardwareSetup(enrollment);
  const [desktop, phone] = participants;
  for (const chain of ["zcash", "solana"]) {
    setup.begin(chain);
    await Promise.all(participants.map(participant => participant.prepare(chain)));
    const signal = AbortSignal.timeout(90_000);
    const peer = createRelayCeremonyPeer({ channel, chain, signal });
    const [result] = await Promise.all([
      coordinateTestChain({ transport, enrollment, chain, protocol: 8,
        participants: [desktop, peer] }),
      phone.serveCeremony(chain),
    ]);
    await setup.verify(chain, result.receiving);
    await Promise.all(participants.map(participant => participant.close()));
    if (chain === "zcash") {
      await Promise.all(participants.map(participant =>
        assert.rejects(participant.commit(chain), /rejected its operation/)));
    }
  }
  assert.deepEqual(await Promise.all(participants.map(p => p.persist())), [true, true]);
  const expected = await testWalletSummary(enrollment.roster, setup.snapshot().receipts);
  await setup.save(expected, () => saveLedgerTestWallet(transport, enrollment),
    () => readLedgerTestWallet(transport));
  assert.equal(setup.snapshot().phase, "BOTH_VERIFIED");
  await verifySavedDeviceProof(enrollment, expected);
}

async function testSeparateSoftwareSeats() {
  const records = new Map();
  const participants = [1, 2].map(seat => separateSoftwareSeat(records, seat));
  let channel;
  try {
    assert.equal(await readLedgerTestWallet(transport), null);
    const { enrollment, invite } = await confirmSeparateRoster(participants);
    assert.equal(records.size, 4);
    channel = await setupRelayChannel(invite, records);
    await finishSeparateSetup(participants, enrollment, channel);
    assert.equal(records.size, 4 + 2 * 2 * 7);
    const before = deviceExchanges;
    for (const chain of ["zcash", "solana"]) {
      const commits = await Promise.all(participants.map(p => p.commit(chain)));
      const encoded = hardwareTestCommitmentPair([1, 2], commits);
      const contributions = await Promise.all(participants.map(p => p.sign(encoded)));
      const aggregateInput = Uint8Array.fromHex(contributions.join(""));
      assert.deepEqual(await Promise.all(participants.map(p => p.verify(
        chain, encoded, aggregateInput,
      ))), [true, true]);
    }
    assert.equal(deviceExchanges, before);
    console.log("Both software seats completed the encrypted key exchanges with the Flex emulator.");
  } finally {
    channel?.close();
    await Promise.all(participants.map(participant => participant.stop()));
  }
}

async function testAllReviewFixtures() {
  const { enrollment, walletHash, setupTransport } = await prepareSavedWallet(false, false);
  await verifySavedDeviceProof(enrollment, walletHash, setupTransport);
  await testPublicSolanaReview();
  await testPrivateReview(9);
  await testZcashReview(false);
  assert.equal(await readLedgerTestWallet(transport), walletHash);
  console.log("The same Flex app kept its saved test wallet and reviewed all four payment fixtures.");
}

function buildZcashFixture(viewingKey) {
  const executable = process.env.ZIGS_ZCASH_FIXTURE_BUILDER;
  if (!executable) throw new Error("Provide the local Zcash fixture builder executable.");
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [], { stdio: ["pipe", "pipe", "ignore"] });
    const chunks = [];
    child.stdout.on("data", chunk => chunks.push(chunk));
    child.once("error", reject);
    child.once("close", code => {
      if (code !== 0) reject(new Error("Could not build the simulated Zcash payment."));
      else resolve(Buffer.concat(chunks).toString().trim());
    });
    child.stdin.on("error", reject);
    child.stdin.end(viewingKey + "\n");
  });
}

async function testZcashTransactionFixture() {
  const { roster, enrollment, walletHash } = await prepareSavedWallet(false, true, 10);
  const before = deviceExchanges;
  const software = await roster.signSimulatedZcash(enrollment, [1, 2], buildZcashFixture);
  assert.deepEqual(software, { pair: [1, 2], actions: 1 });
  assert.equal(deviceExchanges, before, "The software pair must work with the Ledger offline");
  for (const seat of [1, 2]) await checkFlexZcashPair(roster, enrollment, seat);
  const journal = await readLedgerTestAttempt(transport, "zcash");
  assert.deepEqual(journal, { walletHash, generation: 2n, status: "consumed" });
  console.log("All three pairs attached a verified signature to their synthetic Ironwood PCZT.");
}

async function checkFlexZcashPair(roster, enrollment, seat) {
  const wasm = await import("../pkg/zigs_engine.js");
  const pair = [seat, 3];
  let recipient;
  const build = async fvk => {
    const pczt = await buildZcashFixture(fvk);
    const { lines } = JSON.parse(wasm.inspect(pczt, fvk));
    recipient = lines.find(line => line.kind === "output" && line.who.startsWith("utest1"))?.who;
    assert.ok(recipient, "The test wallet engine must identify the external recipient");
    return pczt;
  };
  try {
    observedFixture = new Set();
    assert.deepEqual(await roster.signSimulatedZcash(enrollment, pair, build), { pair, actions: 1 });
    const lines = [...observedFixture];
    const text = lines.join(" ");
    for (const shown of ["Review simulated Zcash", "Zcash Testnet", "Ledger 3 + software " + seat,
      "0.00100000 ZEC", "0.00010000 ZEC", "0.00890000 ZEC", "None"]) {
      assert.ok(observedFixture.has(shown) || text.includes(shown),
        "Missing trusted fixture detail " + shown);
    }
    const to = lines.indexOf("To");
    assert.ok(to >= 0 && lines.slice(to + 1).join("").startsWith(recipient),
      "Flex must display the complete reviewed recipient for each pair");
  } finally { observedFixture = undefined; }
}

if (process.argv[2] === "--zcash-transaction-fixture") await testZcashTransactionFixture();
else if (process.argv[2] === "--all-review-fixtures") await testAllReviewFixtures();
else if (process.argv[2] === "--public-review") await testPublicSolanaReview();
else if (process.argv[2] === "--private-review") await testPrivateReview();
else if (process.argv[2] === "--zcash-review") await testZcashReview();
else if (process.argv[2] === "--separate-seats") await testSeparateSoftwareSeats();
else await testSavedSigning(process.argv[2] === "--uncertain-save");
