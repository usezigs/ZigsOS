import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";
import { MessageChannel, Worker } from "node:worker_threads";
import {
  advanceLedgerTestCounter, beginLedgerTestPairing, beginLedgerTestRoster, ledgerTestPairingEvidence,
  readLedgerAppInfo,
  readLedgerTestAttempt, readLedgerTestWallet, runLedgerFixedVectors,
  runLedgerZcashReviewFixture, saveLedgerTestWallet,
} from "../hardware/ledger-app.js";
import { makeTestRoster, testWalletSummary } from "../dev/hardware/test-roster.js";
import { coordinateTestChain } from "../hardware/ceremony-coordinator.js";
import { createRelayCeremonyPeer } from "../hardware/ceremony-relay.js";
import { connectHardwareSetupChannel } from "../hardware/setup-channel.js";
import { openHardwareSetupInvite } from "../hardware/setup-invite.js";
import { createHardwareSetup } from "../hardware/setup.js";
import { hardwareTestCommitmentPair } from "../hardware/signing-records.js";

const origin = "http://127.0.0.1:8898";
const prompts = new Map([
  [0x02, { choice: "Run test" }],
  [0x04, { choice: "Run test" }],
  [0x08, { review: "Review private SOL" }],
  [0x09, { review: "Review test payment" }],
  [0x0a, { review: "Review test payment" }],
  [0x42, { review: "Review test payment" }],
  [0x11, { review: "Pair a test device" }],
  [0x21, { review: "Check the roster" }],
  [0x2e, { choice: "Save test data" }],
  [0x31, { review: "Run signing test?" }],
]);

async function json(path, value, timeout = 8_000) {
  const request = value ? { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(value) } : {};
  const response = await fetch(origin + path, { ...request, signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error("Speculos " + path + " HTTP " + response.status);
  return response.json();
}

const screen = async () => (await json("/events?currentscreenonly=true")).events;
const swipe = () => json("/finger", {
  action: "press-and-release", x: 405, y: 306, x2: 80, y2: 306, delay: 0.1,
});
const touch = (y, delay = 0.1) => json("/finger", { action: "press-and-release", x: 240, y, delay });

async function approveChoice(label, done) {
  for (let count = 0; count < 60 && !done(); count++) {
    await pause(150);
    const button = (await screen()).find(event => event.text.trim() === label);
    if (button) {
      await touch(button.y + 18);
      return;
    }
  }
}

async function approveReview(title, done, observed) {
  let reviewed = false;
  let previous = "";
  for (let count = 0; count < 60 && !done(); count++) {
    await pause(150);
    const events = await screen();
    const lines = events.map(event => event.text.trim());
    const key = lines.join("|");
    if (key === previous && count % 5 !== 0) continue;
    previous = key;
    reviewed ||= lines.includes(title);
    if (!reviewed) continue;
    if (observed) for (const line of lines) observed.add(line);
    const hold = events.find(event => event.text.trim() === "Hold to sign");
    if (hold) {
      await touch(hold.y + 18, 2.2);
      return;
    }
    await swipe();
  }
}

async function exchange(request, timeout = 15_000, observed) {
  const prompt = prompts.get(request[1]);
  let done = false;
  const response = json("/apdu", { data: request.toHex() }, Math.min(timeout, 60_000))
    .finally(() => { done = true; });
  const acknowledgement = prompt?.choice ? approveChoice(prompt.choice, () => done)
    : prompt?.review && approveReview(prompt.review, () => done, observed);
  const [reply] = await Promise.all([response, acknowledgement]);
  return Uint8Array.fromHex(reply.data);
}

let lastFinish;
let deviceExchanges = 0;
const transport = {
  close() {},
  async exchange(request, timeout) {
    deviceExchanges++;
    if (request[1] === 0x32) lastFinish = request.slice();
    return exchange(request, timeout);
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

async function testPrivateReview() {
  const app = await readLedgerAppInfo(transport);
  assert.equal(app.protocolMinor, 5);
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
  assert.equal(displayed, recipient, "The complete recipient must be displayed in order");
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

async function testZcashReview() {
  const app = await readLedgerAppInfo(transport);
  assert.equal(app.capabilities, 0);
  assert.equal((await exchange(Uint8Array.of(0xe7, 0x09, 0, 0, 1, 0))).toHex(), "6700");
  assert.equal((await exchange(Uint8Array.of(0xe7, 0x09, 0, 0, 0))).toHex(), "019000");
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

async function testSavedSigning(loseSaveReply) {
  const app = await readLedgerAppInfo(transport);
  assert.equal(app.protocolMinor, 8);
  assert.equal(app.capabilities, 0);
  assert.ok(Object.values(await runLedgerFixedVectors(transport)).every(Boolean));
  assert.equal(await advanceLedgerTestCounter(transport), 1n);
  assert.equal(await readLedgerTestWallet(transport), null);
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

if (process.argv[2] === "--public-review") await testPublicSolanaReview();
else if (process.argv[2] === "--private-review") await testPrivateReview();
else if (process.argv[2] === "--zcash-review") await testZcashReview();
else if (process.argv[2] === "--separate-seats") await testSeparateSoftwareSeats();
else await testSavedSigning(process.argv[2] === "--uncertain-save");
