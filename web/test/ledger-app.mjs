import assert from "node:assert/strict";
import { test } from "node:test";
import {
  advanceLedgerTestCounter,
  beginLedgerTestPairing,
  beginLedgerTestRoster,
  ledgerTestPairingEvidence,
  readLedgerAppInfo,
  readLedgerTestCounter,
  readLedgerTestWallet,
  runLedgerFixedVectors,
  runLedgerFrostProbe,
  verifyLedgerTestPairingEvidence,
} from "../hardware/ledger-app.js";

import { hardwareRosterBytes, hardwareRosterConsentBytes } from "../hardware/roster.js";

const appInfo = Uint8Array.of(0x5a, 0x49, 0x47, 0x53, 1, 2, 0, 3, 0, 1, 0, 0, 0x90, 0);
const transport = (instruction, response, timeout) => ({
  async exchange(request, timeoutMs) {
    assert.deepEqual(request, Uint8Array.of(0xe7, instruction, 0, 0, 0));
    assert.equal(timeoutMs, timeout);
    return response;
  },
});

test("decodes the app info response without inferring identity or signing support", async () => {
  const result = await readLedgerAppInfo(transport(1, appInfo));
  assert.deepEqual(result, {
    protocolMajor: 1,
    protocolMinor: 2,
    appVersion: "0.3.0",
    deviceClass: 1,
    capabilities: 0,
  });
  assert.equal(Object.isFrozen(result), true);
});

test("reports the wrong application or unsupported app protocol", async () => {
  await assert.rejects(readLedgerAppInfo(transport(1, Uint8Array.of(0x6d, 0))), {
    code: "wrong-app",
  });
  const alternate = appInfo.slice();
  alternate[4] = 2;
  await assert.rejects(readLedgerAppInfo(transport(1, alternate)), {
    code: "unsupported-app-version",
  });
});

test("the fixed-vector command accepts no host payload and verifies response shape", async () => {
  assert.deepEqual(await runLedgerFixedVectors(transport(
    2, Uint8Array.of(1, 0, 1, 1, 0x90, 0), 60_000,
  )), {
    pallas: true, ed25519: false, entropySource: true, solanaAddress: true,
  });
  await assert.rejects(runLedgerFixedVectors(transport(
    2, Uint8Array.of(2, 1, 1, 1, 0x90, 0), 60_000,
  )), { code: "invalid-response" });
});

test("multisig probe accepts no host payload and returns neither keys nor signatures", async () => {
  assert.deepEqual(await runLedgerFrostProbe(transport(
    5, Uint8Array.of(1, 0, 0x90, 0), 90_000,
  )), { zcash: true, solana: false });
  await assert.rejects(runLedgerFrostProbe(transport(
    5, Uint8Array.of(1, 1, 0, 0x90, 0), 90_000,
  )), { code: "invalid-response" });
});

test("test counter read and write have different commands and never retry rejection", async () => {
  const prior = Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 42, 0x90, 0);
  assert.equal(await readLedgerTestCounter(transport(3, prior)), 42n);
  await assert.rejects(advanceLedgerTestCounter(transport(
    4, Uint8Array.of(0x69, 0x85), 60_000,
  )), { code: "device-rejected" });
});

async function pairingTransport({ altered = false } = {}) {
  const identity = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", identity.publicKey));
  const keys = new Uint8Array(96);
  keys.set(raw);
  keys.fill(2, 32, 64);
  keys.fill(3, 64);
  const domain = new TextEncoder().encode("Zigs_HardwarePair_v1\0");
  let transcript;
  let expectedRoster;
  let complete;
  let closed = false;
  return {
    get closed() { return closed; },
    expectRoster(roster) { expectedRoster = roster; },
    async close() { closed = true; },
    async exchange(request) {
      assert.equal(request[0], 0xe7);
      assert.equal(request[4], request.length - 5);
      if (request[1] === 0x10) {
        const payload = request.subarray(5);
        assert.equal(payload.length, 46);
        assert.deepEqual(payload.slice(0, 3), Uint8Array.of(1, 2, 3));
        assert.equal(payload[13], 3);
        transcript = Uint8Array.of(...domain, ...payload, ...keys);
        return Uint8Array.of(...keys, 0x90, 0);
      }
      if (request[1] >= 0x20) {
        assert.ok(expectedRoster);
        const bytes = hardwareRosterBytes(expectedRoster);
        if (request[1] === 0x20) {
          assert.deepEqual(request.slice(5), bytes.slice(0, 224));
          return Uint8Array.of(0x90, 0);
        }
        if (request[1] === 0x21) {
          assert.deepEqual(request.slice(5), bytes.slice(224));
          const signed = await hardwareRosterConsentBytes(expectedRoster, 3);
          const result = await crypto.subtle.sign("Ed25519", identity.privateKey, signed);
          complete = new Uint8Array(result);
          return Uint8Array.of(...complete, 0x90, 0);
        }
        assert.equal(request[1], 0x22);
        assert.equal(request[4], 192);
        assert.deepEqual(request.slice(-64), complete);
        const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        return Uint8Array.of(...hash, 0x90, 0);
      }
      assert.equal(request[1], 0x11);
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", transcript));
      assert.deepEqual(request.slice(5), digest);
      if (altered) transcript[domain.length + 14] ^= 1;
      const signature = new Uint8Array(
        await crypto.subtle.sign("Ed25519", identity.privateKey, transcript),
      );
      return Uint8Array.of(...signature, 0x90, 0);
    },
  };
}

test("pairing proves a fresh device identity and independent chain peer keys", async () => {
  const transport = await pairingTransport();
  const candidate = await beginLedgerTestPairing(transport, "42".repeat(10), 3);
  assert.match(candidate.code, /^([0-9A-F]{4} ){7}[0-9A-F]{4}$/);
  const verified = await candidate.confirm();
  assert.equal(verified.identity.length, 64);
  assert.equal(verified.zcashBox, "02".repeat(32));
  assert.equal(verified.solanaBox, "03".repeat(32));
  await assert.rejects(candidate.confirm(), { code: "pairing-restart" });
});

test("the invited phone verifies only its own challenge and the exact device keys", async () => {
  const transport = await pairingTransport();
  const challenge = "11".repeat(32);
  const pairing = await beginLedgerTestPairing(transport, "42".repeat(10), 3, { challenge });
  const verified = await pairing.confirm();
  const evidence = ledgerTestPairingEvidence(verified);
  const candidate = structuredClone(verified);
  assert.equal(await verifyLedgerTestPairingEvidence(candidate, evidence, challenge), true);
  assert.throws(() => ledgerTestPairingEvidence(candidate), { code: "pairing-restart" });
  assert.equal(await verifyLedgerTestPairingEvidence(candidate, evidence, "22".repeat(32)), false);
  assert.equal(await verifyLedgerTestPairingEvidence(
    { ...candidate, solanaBox: "22".repeat(32) }, evidence, challenge,
  ), false);
  assert.equal(await verifyLedgerTestPairingEvidence(
    { ...candidate, walletId: "55".repeat(10) }, evidence, challenge,
  ), false);
  assert.equal(await verifyLedgerTestPairingEvidence(
    candidate, { ...evidence, signature: "ab".repeat(64) }, challenge,
  ), false);
});

test("a proof for a different challenge closes the connection", async () => {
  const transport = await pairingTransport({ altered: true });
  const candidate = await beginLedgerTestPairing(transport, "42".repeat(10), 3);
  await assert.rejects(candidate.confirm(), { code: "pairing-proof-failed" });
  assert.equal(transport.closed, true);
});

test("the roster is confirmed by its paired device and all three seats", async () => {
  const transport = await pairingTransport();
  const candidate = await beginLedgerTestPairing(transport, "42".repeat(10), 3);
  const paired = await candidate.confirm();
  const software = await Promise.all([1, 2].map(() =>
    crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"])));
  const seats = await Promise.all(software.map(async (keys, index) => {
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey));
    return {
      number: index + 1, kind: "software", identity: raw.toHex(),
      zcashBox: (index === 0 ? "11" : "12").repeat(32),
      solanaBox: (index === 0 ? "21" : "22").repeat(32),
    };
  }));
  const roster = {
    walletId: paired.walletId, zcashCeremony: "40".repeat(32), solanaCeremony: "41".repeat(32),
    seats: [...seats, {
      number: 3, kind: "hardware", identity: paired.identity,
      zcashBox: paired.zcashBox, solanaBox: paired.solanaBox,
    }],
  };
  transport.expectRoster(roster);
  const review = await beginLedgerTestRoster(transport, roster, paired);
  const hardware = await review.review();
  const signatures = await Promise.all(software.map(async (keys, index) => {
    const seat = index + 1;
    const message = await hardwareRosterConsentBytes(roster, seat);
    const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", keys.privateKey, message));
    return { seat, signature: signature.toHex() };
  }));
  const enrolled = await review.verify([...signatures, hardware]);
  assert.match(enrolled.rosterHash, /^[a-f0-9]{64}$/);
  await assert.rejects(review.verify([...signatures, hardware]), { code: "pairing-restart" });
  await assert.rejects(beginLedgerTestRoster(transport, roster, { ...paired }), {
    code: "pairing-restart",
  });
});

test("saved wallet status returns only the digest of the public record", async () => {
  const absent = Uint8Array.of(0, 0x90, 0);
  assert.equal(await readLedgerTestWallet(transport(0x2f, absent)), null);
  const bytes = Uint8Array.of(1, ...new Uint8Array(32).fill(42), 0x90, 0);
  assert.equal(await readLedgerTestWallet(transport(0x2f, bytes)), "2a".repeat(32));
  bytes[0] = 2;
  await assert.rejects(readLedgerTestWallet(transport(0x2f, bytes)), { code: "invalid-response" });
});
