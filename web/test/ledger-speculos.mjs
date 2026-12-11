import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";
import {
  advanceLedgerTestCounter, beginLedgerTestPairing, readLedgerAppInfo, readLedgerTestAttempt,
  readLedgerTestWallet, runLedgerFixedVectors,
} from "../hardware/ledger-app.js";
import { makeTestRoster } from "../dev/hardware/test-roster.js";

const origin = "http://127.0.0.1:8898";
const prompts = new Map([
  [0x02, { choice: "Run test" }],
  [0x04, { choice: "Run test" }],
  [0x08, { choice: "Run test" }],
  [0x09, { review: "Review test payment" }],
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

async function testPrivateReview() {
  const app = await readLedgerAppInfo(transport);
  assert.equal(app.protocolMinor, 5);
  assert.equal(app.capabilities, 0);
  assert.equal((await exchange(Uint8Array.of(0xe7, 0x08, 0, 0, 1, 0))).toHex(), "6700");
  assert.equal((await exchange(Uint8Array.of(0xe7, 0x08, 0, 0, 0))).toHex(), "019000");
  console.log("The native Flex private SOL fixture verified its statement and ciphertexts.");
}

async function testZcashReview() {
  const app = await readLedgerAppInfo(transport);
  assert.equal(app.capabilities, 0);
  assert.equal((await exchange(Uint8Array.of(0xe7, 0x09, 0, 0, 1, 0))).toHex(), "6700");
  const observed = new Set();
  const passed = await exchange(Uint8Array.of(0xe7, 0x09, 0, 0, 0), 25_000, observed);
  assert.equal(passed.toHex(), "019000");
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
  console.log("The Flex reviewed the fixture and displayed the Zcash payment details.");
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

if (process.argv[2] === "--private-review") await testPrivateReview();
else if (process.argv[2] === "--zcash-review") await testZcashReview();
else await testSavedSigning(process.argv[2] === "--uncertain-save");
